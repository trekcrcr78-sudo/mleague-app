// データから画面用の値を組み立てる（DOM には触らない）。

import { state } from "./store.js";
import { jstNow, mdLabel, round1, todayStr } from "./format.js";

export function teamShort(id) { return state.data.teams[id]?.short ?? id ?? ""; }
export function teamName(id) { return state.data.teams[id]?.name ?? id ?? ""; }

// 推しチームを先頭に（残りは元の並びのまま）。絞り込みボタン・グラフのチームボタン・日程の卓で使う
export function favFirst(teams) {
  return state.fav && teams.includes(state.fav) ? [state.fav, ...teams.filter(t => t !== state.fav)] : teams;
}
// 現在の順位順のチーム（推しチームが先頭）
export function teamsForPicking() {
  return favFirst(state.data.standings.map(r => r.team));
}

export function allMatches() {
  const byMonth = state.data.matchesByMonth;
  return Object.keys(byMonth).sort().flatMap(k => byMonth[k]);
}

// 選手名 -> 今季の成績（レギュラー）
let pmCache = { key: null, map: null };
function playerIndex() {
  if (pmCache.key !== state.data) pmCache = { key: state.data, map: new Map(state.data.players.map(p => [p.name, p])) };
  return pmCache.map;
}
export function currentPlayer(name) { return playerIndex().get(name) ?? null; }

// 今季の所属選手か（今季の成績表か、公式チームページに載っている）
export function isActive(name) {
  return playerIndex().has(name) || !!state.history?.players?.[name];
}
// 今の所属チーム。現役でなければ最後に出場したシーズンのチーム
export function teamOfPlayer(name) {
  const t = playerIndex().get(name)?.team ?? state.history?.players?.[name]?.team;
  if (t) return t;
  return seasonRows(name)[0]?.team;
}
export function rosterNames({ activeOnly = false } = {}) {
  const names = new Set(playerIndex().keys());
  for (const n of Object.keys(state.history?.players ?? {})) names.add(n);
  if (!activeOnly) for (const s of pastSeasons()) for (const r of seasonTable(s)) names.add(r.name);
  return [...names];
}

export function matchStatus(m) {
  const today = todayStr();
  if (m.finished) return "done";
  if (m.date === today) return jstNow().getUTCHours() >= 19 ? "live" : "today";
  if (m.date < today) return m.games.length ? "done" : "pending";
  return "upcoming";
}

// 今日の卓が何回戦まで終わったか（取り込み時点。照合できないときは null）
export function livePhase(m) {
  const p = state.data.standingsProgress;
  if (!p || p.day !== m.date) return null;
  const t = p.tables?.find(t => t.no === tableNo(m));
  return t && !t.checking ? t : null;
}

// いま対局中か（19時以降で、2半荘とも終わったと確認できていない今日の卓）
export function isLiveNow(m) {
  if (matchStatus(m) !== "live") return false;
  const ph = livePhase(m);
  return !ph || ph.reflected < 2;
}

// 中継へのリンク（公式の日程ページの各卓のもの。無ければ ABEMA の麻雀チャンネル）
const ABEMA_MAHJONG = "https://abema.tv/now-on-air/mahjong";
export function watchUrl(m) {
  return typeof m.watch === "string" && m.watch.startsWith("https://abema.tv/") ? m.watch : ABEMA_MAHJONG;
}

// 対局履歴も個人成績と同じ時点（playersAsOf）までにそろえる
export function playerLog(name) {
  const asOf = state.data.playersAsOf;
  const rows = [];
  for (const m of allMatches()) {
    if (asOf && m.date > asOf) continue;
    for (const g of m.games) for (const r of g.results) if (r.name === name) rows.push({ date: m.date, no: g.no, ...r, match: m, game: g });
  }
  return rows.reverse();
}

// 個人成績がいつの時点のものか。pending = それより後に結果が出ている日（まとめて更新待ち）
export function playersAsOfInfo() {
  const asOf = state.data.playersAsOf ?? null;
  const later = allMatches().filter(m => m.games.length && (!asOf || m.date > asOf)).map(m => m.date);
  return { asOf, pending: later.length ? later.sort().at(-1) : null };
}

// ---------- 過去シーズン・通算（レギュラーシーズン） ----------
// 過去シーズンの成績は3つの出どころを重ねる（後のものほど優先）
//   1. Wikipedia の各シーズン記事: 引退・退団した選手も含む全選手、当時の所属チーム
//   2. 公式チームページの対戦成績: 今季の所属選手の5項目
//   3. このアプリが保存した公式の成績（archive）: 2026-27 以降の全項目
let stCache = { key: null, map: new Map() };
export function seasonTable(season) {
  if (stCache.key !== state.history) stCache = { key: state.history, map: new Map() };
  if (stCache.map.has(season)) return stCache.map.get(season);
  const rows = new Map();
  for (const r of state.history?.wiki?.seasons?.[season] ?? []) rows.set(r.name, { ...r, source: "wiki" });
  for (const [name, p] of Object.entries(state.history?.players ?? {})) {
    const off = p.regular.find(r => r.season === season);
    if (off) rows.set(name, { team: p.team, ...rows.get(name), name, ...off, source: "official" });
  }
  if (season !== state.data.season) {
    for (const r of state.history?.archive?.[season] ?? []) if (r.games) rows.set(r.name, { ...rows.get(r.name), ...r, source: "official" });
  }
  const list = [...rows.values()].filter(r => r.games).map(withDerived);
  stCache.map.set(season, list);
  return list;
}

export function pastSeasons() {
  const set = new Set([
    ...Object.keys(state.history?.wiki?.seasons ?? {}),
    ...Object.keys(state.history?.archive ?? {}),
    ...Object.values(state.history?.players ?? {}).flatMap(p => p.regular.map(r => r.season)),
  ]);
  set.delete(state.data.season);
  return [...set].sort().reverse();
}

// 着順の回数があれば、平均着順・トップ率・4着回避率を正確に計算し直す
function withDerived(r) {
  const out = { ...r, perGame: r.games ? r.points / r.games : null };
  if ([1, 2, 3, 4].every(k => r["r" + k] != null)) {
    out.avgRank ??= (r.r1 + 2 * r.r2 + 3 * r.r3 + 4 * r.r4) / r.games;
    out.topRate ??= r.r1 / r.games;
    out.lastAvoidRate = 1 - r.r4 / r.games;
  }
  return out;
}

// 1選手のシーズンごとの行（新しい順）。current=今季
export function seasonRows(name) {
  const rows = [];
  const p = currentPlayer(name);
  if (p?.games) rows.push(withDerived({ ...p, season: state.data.season, current: true }));
  for (const s of pastSeasons()) {
    const r = seasonTable(s).find(x => x.name === name);
    if (r) rows.push({ ...r, season: s });
  }
  return rows;
}

// 行をまとめる。平均打点はアガリ回数が公開されていないため半荘数で加重した近似値
export function aggregate(rows) {
  const games = rows.reduce((a, r) => a + (r.games || 0), 0);
  if (!games) return null;
  const sum = k => rows.reduce((a, r) => a + (r[k] || 0), 0);
  const weighted = k => rows.reduce((a, r) => a + (r[k] ?? 0) * (r.games || 0), 0) / games;
  const hasRanks = rows.every(r => [1, 2, 3, 4].every(k => r["r" + k] != null));
  const r = hasRanks ? [1, 2, 3, 4].map(k => sum("r" + k)) : null;
  const points = sum("points");
  return {
    points: round1(points),
    games,
    perGame: points / games,
    r1: r?.[0] ?? null,
    topRate: r ? r[0] / games : null,
    avgRank: r ? (r[0] + 2 * r[1] + 3 * r[2] + 4 * r[3]) / games : null,
    lastAvoidRate: r ? 1 - r[3] / games : weighted("lastAvoidRate"),
    avgWin: weighted("avgWin"),
    bestScore: Math.max(...rows.map(x => x.bestScore ?? 0)) || null,
    seasons: new Set(rows.map(x => x.season)).size,
    firstSeason: rows.map(x => x.season).sort()[0],
    lastSeason: rows.map(x => x.season).sort().at(-1),
  };
}

export function careerOf(name) { return aggregate(seasonRows(name)); }

export function wikiSource(season) { return state.history?.wiki?.sources?.[season] ?? null; }

// ---------- ポイント推移 ----------
export function progression() {
  const teams = Object.keys(state.data.teams);
  const cum = Object.fromEntries(teams.map(t => [t, 0]));
  const points = [{ label: "開幕", date: null, values: { ...cum } }];
  const byDate = new Map();
  for (const m of allMatches()) {
    if (!m.games.length) continue;
    if (!byDate.has(m.date)) byDate.set(m.date, []);
    byDate.get(m.date).push(m);
  }
  for (const [d, ms] of [...byDate].sort()) {
    for (const m of ms) for (const g of m.games) for (const r of g.results) {
      const t = teamOfPlayer(r.name);
      if (t) cum[t] = round1(cum[t] + r.point);
    }
    points.push({ label: mdLabel(d), date: d, values: { ...cum } });
  }
  // 順位表の方が先に更新されることがあるので、差があれば「最新」として公式の値で締める
  const official = Object.fromEntries(state.data.standings.map(r => [r.team, r.points]));
  if (teams.some(t => official[t] != null && Math.abs(official[t] - cum[t]) > 0.05)) {
    points.push({ label: "最新", date: null, latest: true, values: { ...cum, ...official } });
  }
  return points;
}

// グラフで色付けするチーム。選んだもの（全部外した＝色付けなし も含めて）をそのまま使う。
// まだ選んでいないときは推しチームだけ（推しチームがなければ色付けなし）
export function chartSelection() {
  if (Array.isArray(state.chartTeams)) return state.chartTeams.filter(t => state.data.teams[t]);
  return state.fav ? [state.fav] : [];
}

// ---------- 個人タイトル（Wikipedia「Mリーグ」個人タイトル） ----------
export const AWARD_ORDER = ["MVP", "最高スコア賞", "平均打点賞", "4着回避率賞", "最多トップ賞"];
export const AWARD_SHORT = { "MVP": "MVP", "最高スコア賞": "最高スコア", "平均打点賞": "平均打点", "4着回避率賞": "4着回避", "最多トップ賞": "最多トップ" };
const byAward = (a, b) => AWARD_ORDER.indexOf(a.award) - AWARD_ORDER.indexOf(b.award);

export function titlesOf(name) {
  return (state.history?.wiki?.titles ?? []).filter(t => t.name === name)
    .sort((a, b) => b.season.localeCompare(a.season) || byAward(a, b));
}
export function titlesInSeason(season) {
  const map = new Map();
  for (const t of (state.history?.wiki?.titles ?? []).filter(t => t.season === season).sort(byAward)) {
    if (!map.has(t.name)) map.set(t.name, []);
    map.get(t.name).push(t.award);
  }
  return map;
}

// ---------- 過去シーズンのチーム順位（ステージ別） ----------
export function standingSeasons() {
  return Object.keys(state.history?.standings ?? {}).filter(s => s !== state.data.season).sort().reverse();
}

// ---------- ポストシーズン（セミファイナル・ファイナル）の個人成績 ----------
// 出どころ: 今季=公式（毎日3時にまとめて更新）、過去=アプリが保存した公式の成績 → なければ Wikipedia
export function postseasonRows(name) {
  const rows = [];
  const add = (season, stages, current) => {
    for (const stage of ["F", "SF"]) {
      const r = stages?.[stage]?.find(x => x.name === name);
      if (r?.games) rows.push({ season, stage, current, team: r.team, points: r.points, games: r.games });
    }
  };
  const cur = state.data.season;
  add(cur, state.data.postseason, true);
  const done = new Set([cur]);
  for (const [season, stages] of Object.entries(state.history?.archivePost ?? {})) {
    if (done.has(season)) continue;
    add(season, stages, false); done.add(season);
  }
  for (const [season, stages] of Object.entries(state.history?.wiki?.postseason ?? {})) {
    if (!done.has(season)) add(season, stages, false);
  }
  return rows.sort((a, b) => b.season.localeCompare(a.season) || (a.stage === "F" ? -1 : 1));
}

// 何卓目か（試合IDの末尾 "2026-09-21-2" の 2）。推しチームで絞り込んでも番号は変わらない
export function tableNo(m) { return Number(m.id.split("-").pop()); }

// ---------- チーム順位にどの試合まで反映されているか ----------
// 取り込みのたびに各卓のポイントが動いた回数を数えた結果（scraper の standings_progress）
export function standingsProgress() {
  const p = state.data.standingsProgress;
  if (!p?.tables?.length) return null;
  // 前の開催日のうち、試合結果がそろっている最後の日（公式の更新が止まったときは prevDay より前になる）
  const byDay = new Map();
  for (const m of allMatches()) if (m.date < p.day) byDay.set(m.date, (byDay.get(m.date) ?? true) && m.games.length > 0);
  const asOf = [...byDay].filter(([, ok]) => ok).map(([d]) => d).sort().at(-1) ?? null;
  return { day: p.day, prevDay: asOf, tables: p.tables, single: p.tables.length === 1 };
}

// ---------- 今季の順位表の追加列 ----------
export const SEMIFINAL_SPOTS = 6;

// セミファイナルボーダー差: 1〜6位は7位との差（＋）、7位以下は6位との差（▲）
export function borderDiffs() {
  const rows = [...state.data.standings].sort((a, b) => a.rank - b.rank);
  const p6 = rows[SEMIFINAL_SPOTS - 1]?.points, p7 = rows[SEMIFINAL_SPOTS]?.points;
  if (p6 == null || p7 == null) return {};
  return Object.fromEntries(rows.map(r => [r.team, round1(r.rank <= SEMIFINAL_SPOTS ? r.points - p7 : r.points - p6)]));
}

// セミファイナル争い（レギュラーシーズン中だけ）。相手チームが残りを±0で進んだ場合の1半荘平均の目安
//   6位以内: 7位に抜かれないために、1半荘平均いくつまで負けてよいか（pace は負の数）
//   7位以下: 6位に追いつくために、1半荘平均いくつ必要か（pace は正の数）
export function borderRace(team) {
  if (state.data.regularComplete) return null;
  const rows = [...state.data.standings].sort((a, b) => a.rank - b.rank);
  const me = rows.find(r => r.team === team);
  const inside = me && me.rank <= SEMIFINAL_SPOTS;
  const rival = rows[inside ? SEMIFINAL_SPOTS : SEMIFINAL_SPOTS - 1];
  const remaining = me ? me.totalGames - me.games : 0;
  if (!me || !rival || remaining <= 0) return null;
  const diff = round1(me.points - rival.points);
  return { inside, rank: me.rank, rival: rival.team, rivalRank: rival.rank, diff, remaining, pace: -diff / remaining };
}

// 着順ごとの平均ポイント（通算）: 過去シーズンの全選手の「1〜4着の回数とポイント」から最小二乗で求める。
// 2018-19〜2025-26 で 1着 +65.6 / 2〜4着 平均 ▲21.8 ほど。データが無いときはその値を使う
let avgCache = { key: null, v: null };
export function placementAverages() {
  if (avgCache.key === state.history && avgCache.v) return avgCache.v;
  const rows = Object.values(state.history?.wiki?.seasons ?? {}).flat().filter(r => [1, 2, 3, 4].every(k => r["r" + k] != null) && r.points != null);
  let v = { top: 65.6, other: -21.8, games: 0 };
  if (rows.length >= 20) {
    // 1〜4着それぞれの平均を当てはめる（points ≒ a1*r1 + a2*r2 + a3*r3 + a4*r4）。2〜4着は3つの平均
    const M = [0, 1, 2, 3].map(() => [0, 0, 0, 0, 0]);
    for (const r of rows) {
      const x = [r.r1, r.r2, r.r3, r.r4];
      for (let i = 0; i < 4; i++) { for (let k = 0; k < 4; k++) M[i][k] += x[i] * x[k]; M[i][4] += x[i] * r.points; }
    }
    for (let c = 0; c < 4; c++) {   // ガウスの消去法
      for (let r = 0; r < 4; r++) if (r !== c) {
        const f = M[r][c] / M[c][c];
        for (let k = c; k < 5; k++) M[r][k] -= f * M[c][k];
      }
    }
    const a = M.map((row, i) => row[4] / row[i]);
    if (a.every(Number.isFinite)) v = { top: a[0], other: (a[1] + a[2] + a[3]) / 3, games: rows.reduce((s, r) => s + r.r1 + r.r2 + r.r3 + r.r4, 0) };
  }
  avgCache = { key: state.history, v };
  return v;
}

// セミファイナル進出ライン（6位）に並ぶには、残りの半荘のうち何回トップが要るか（相手チームはこの先±0、
// トップは平均 +top、それ以外は平均 other とみなす）。{ team: { need, left } }  need が left を超えたら届かない計算
export function topsNeeded() {
  if (state.data.regularComplete) return {};
  const rows = [...state.data.standings].sort((a, b) => a.rank - b.rank);
  const p6 = rows[SEMIFINAL_SPOTS - 1], p7 = rows[SEMIFINAL_SPOTS];
  if (!p6 || !p7) return {};
  const { top, other } = placementAverages();
  const out = {};
  for (const r of rows) {
    const left = r.totalGames - r.games;
    const rival = r.rank <= SEMIFINAL_SPOTS ? p7 : p6;
    const gap = rival.points - r.points;   // 追いつくのに要るポイント（圏内はマイナス＝リード）
    out[r.team] = { need: Math.max(0, Math.ceil((gap - other * left) / (top - other))), left };
  }
  return out;
}

// セミファイナル進出確率（と1位になる確率）。残りの日程どおりに半荘を戦い、各半荘の着順はくじ引き
// （全チーム同じ強さ）、着順ごとのポイントは今季の実際の結果からランダムに選ぶ。これを RUNS 回くり返す。
// データが変わるまで結果を使い回す。{ runs, left, teams: { team: { semi, first } } }  semi/first は 0〜1
const RUNS = 20000;
let simCache = { key: null, v: null };
export function raceOdds() {
  if (simCache.key === state.data) return simCache.v;
  const rows = [...state.data.standings].sort((a, b) => a.rank - b.rank);
  const teams = rows.map(r => r.team);
  const idx = Object.fromEntries(teams.map((t, i) => [t, i]));
  // 着順ごとのポイントの実例（今季）。少ないうちは通算の平均値を使う
  const samples = [[], [], [], []];
  const tables = [];
  for (const m of allMatches()) {
    for (const g of m.games) for (const r of g.results) samples[r.rank - 1].push(r.point);
    const left = m.finished ? 0 : Math.max(0, 2 - m.games.length);
    if (left && m.teams.every(t => t in idx)) for (let i = 0; i < left; i++) tables.push(m.teams.map(t => idx[t]));
  }
  if (samples.some(s => s.length < 30)) [65.6, 9.3, -20.7, -54.1].forEach((v, i) => { samples[i] = [v]; });
  const n = teams.length, cut = SEMIFINAL_SPOTS;
  const semi = new Array(n).fill(0), first = new Array(n).fill(0);
  const base = rows.map(r => r.points);
  const pts = new Float64Array(n), order = new Array(n);
  const seat = [0, 1, 2, 3];
  for (let run = 0; run < (tables.length ? RUNS : 1); run++) {
    for (let i = 0; i < n; i++) { pts[i] = base[i]; order[i] = i; }
    for (const tb of tables) {
      for (let i = 3; i > 0; i--) { const j = (Math.random() * (i + 1)) | 0; [seat[i], seat[j]] = [seat[j], seat[i]]; }
      for (let k = 0; k < 4; k++) { const s = samples[k]; pts[tb[seat[k]]] += s[(Math.random() * s.length) | 0]; }
    }
    order.sort((a, b) => pts[b] - pts[a]);
    for (let i = 0; i < cut && i < n; i++) semi[order[i]]++;
    first[order[0]]++;
  }
  const runs = tables.length ? RUNS : 1;
  const v = { runs, left: tables.length, teams: Object.fromEntries(teams.map((t, i) => [t, { semi: semi[i] / runs, first: first[i] / runs }])) };
  simCache = { key: state.data, v };
  return v;
}

// 確率の表示（0.1%未満は <0.1%、99.9%を超えたら >99.9%。残り試合がなければ確定／なし）
export function oddsLabel(p, left) {
  if (!left) return p >= 1 ? "確定" : "なし";
  if (p < 0.0005) return "<0.1%";
  if (p > 0.9995) return ">99.9%";
  return `${(p * 100).toFixed(1)}%`;
}

// 各チームの今季の着順回数（試合結果から数える）
export function teamPlacements() {
  const out = {};
  for (const m of allMatches()) for (const g of m.games) for (const r of g.results) {
    const t = teamOfPlayer(r.name);
    if (!t) continue;
    out[t] ??= [0, 0, 0, 0];
    out[t][r.rank - 1]++;
  }
  return out;
}

// ---------- チームの着順（今季は試合結果から、過去は各選手の成績をチームごとに合計） ----------
const emptyRanks = () => ({ games: 0, points: 0, r1: 0, r2: 0, r3: 0, r4: 0 });
function addRanks(acc, r) {
  acc.games += r.games || 0; acc.points += r.points || 0;
  for (const k of [1, 2, 3, 4]) acc["r" + k] += r["r" + k] || 0;
  return acc;
}
export function rankRates(c) {
  if (!c?.games) return null;
  return { ...c, points: round1(c.points), topRate: c.r1 / c.games, rentaiRate: (c.r1 + c.r2) / c.games,
    lastAvoidRate: 1 - c.r4 / c.games, avgRank: (c.r1 + 2 * c.r2 + 3 * c.r3 + 4 * c.r4) / c.games, perGame: c.points / c.games };
}

// 過去シーズンの1ステージでのチームごとの着順回数（各選手の成績をチームごとに合計）。{ team: { games, r1..r4 } }
export function stagePlacements(season, stage) {
  const hist = state.history ?? {};
  const list = stage === "R"
    ? (hist.archive?.[season] && season !== state.data.season ? hist.archive[season] : hist.wiki?.seasons?.[season])
    : (hist.archivePost?.[season] ?? hist.wiki?.postseason?.[season])?.[stage];
  const out = {};
  for (const r of list ?? []) {
    if (!r.team) continue;
    const c = out[r.team] ??= emptyRanks();
    addRanks(c, r);
  }
  return out;
}

// 今季（レギュラー）の着順。asOf = 結果が載っている最後の日
export function teamSeasonRanks(team) {
  const c = emptyRanks();
  let asOf = null;
  for (const m of allMatches()) {
    if (!m.teams.includes(team)) continue;
    for (const g of m.games) for (const r of g.results) {
      if (teamOfPlayer(r.name) !== team) continue;
      c.games++; c.points += r.point; c["r" + r.rank]++; asOf = m.date;
    }
  }
  return c.games ? { ...rankRates(c), asOf } : null;
}

// シーズン別（レギュラー）。過去は Wikipedia → アプリが保存した公式の成績（あれば優先）
export function teamCareerRows(team) {
  const cur = state.data.season;
  const rows = [];
  const now = teamSeasonRanks(team);
  const st = state.data.standings.find(r => r.team === team);
  if (now) rows.push({ ...now, season: cur, current: true, rank: st?.rank ?? null, points: st?.points ?? now.points });
  const seasons = { ...(state.history?.wiki?.seasons ?? {}), ...(state.history?.archive ?? {}) };
  for (const [season, list] of Object.entries(seasons)) {
    if (season === cur) continue;
    const c = rankRates(list.filter(r => r.team === team).reduce(addRanks, emptyRanks()));
    if (!c) continue;
    const R = state.history?.standings?.[season]?.R ?? [];
    const i = R.findIndex(r => r.team === team);
    rows.push({ ...c, season, rank: i >= 0 ? i + 1 : null, points: i >= 0 ? R[i].points : c.points });
  }
  return rows.sort((a, b) => b.season.localeCompare(a.season));
}

export function teamTotal(rows) {
  const c = rows.reduce(addRanks, emptyRanks());
  return rankRates(c);
}

// ポストシーズン（ステージ内の成績）。今季=公式（毎日3時）、過去=保存した公式の成績 → なければ Wikipedia
export function teamPostRows(team) {
  const cur = state.data.season;
  const archive = state.history?.archivePost ?? {}, wiki = state.history?.wiki?.postseason ?? {};
  const seasons = new Set([...Object.keys(wiki), ...Object.keys(archive), cur]);
  const rows = [];
  for (const season of seasons) {
    const stages = season === cur ? state.data.postseason : (archive[season] ?? wiki[season]);
    for (const stage of ["F", "SF"]) {
      const c = rankRates((stages?.[stage] ?? []).filter(r => r.team === team).reduce(addRanks, emptyRanks()));
      if (c) rows.push({ ...c, season, stage, current: season === cur });
    }
  }
  return rows.sort((a, b) => b.season.localeCompare(a.season));
}

// ---------- 役満（Wikipedia「Mリーグ」役満達成一覧） ----------
export const STAGE_NAME = { R: "レギュラー", SF: "セミファイナル", F: "ファイナル" };
export function yakumanRows() {
  return [...(state.history?.yakuman?.rows ?? [])].sort((a, b) => b.date.localeCompare(a.date) || (b.game ?? 0) - (a.game ?? 0));
}
export function yakumanOf(name) {
  const rows = yakumanRows();
  return { won: rows.filter(r => r.winner === name), dealt: rows.filter(r => r.loser === name) };
}

// ---------- 推しチームのまとめ（日程タブの一番上） ----------
// 今日の対局（なければ次の対局）と、直近の半荘の着順（新しい→古い）
export function favSummary(team, recentCount = 5) {
  const today = todayStr();
  const matches = allMatches();
  const mine = matches.filter(m => m.teams.includes(team));
  const match = mine.find(m => m.date === today) ?? mine.find(m => m.date > today && !m.finished) ?? null;
  const tablesThatDay = match ? matches.filter(m => m.date === match.date).length : 0;
  const recent = [];
  let last = null;   // 着順に入っている最後の半荘 { date, no }
  for (const m of mine) for (const g of [...m.games].sort((a, b) => a.no - b.no)) {
    const r = g.results.find(x => teamOfPlayer(x.name) === team);
    if (r) { recent.push(r.rank); last = { date: m.date, no: g.no }; }
  }
  // 対局が始まっている（19時以降）のに結果がまだ載っていない日
  const begun = d => d < today || (d === today && jstNow().getUTCHours() >= 19);
  const waiting = mine.find(m => !m.games.length && begun(m.date) && (!last || m.date > last.date))?.date ?? null;
  return { match, isToday: match?.date === today, tablesThatDay, recent: recent.slice(-recentCount).reverse(), last, waiting };
}
