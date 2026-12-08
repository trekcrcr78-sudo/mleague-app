// 順位タブ: 今季の順位表とポイント推移、過去シーズンのステージ別最終順位、歴代1位

import { actions } from "../actions.js";
import { drawProgression } from "../chart.js";
import { note, sectionTitle, sourceNote } from "../components.js";
import { chipRow, h, pressable } from "../dom.js";
import { dayLabel, pt, ptClass } from "../format.js";
import { borderDiffs, oddsLabel, placementAverages, raceOdds, SEMIFINAL_SPOTS, stagePlacements, topsNeeded, standingSeasons, standingsProgress, teamPlacements, teamShort } from "../model.js";
import { set, state } from "../store.js";

const STAGES = [["R", "レギュラーシーズン"], ["SF", "セミファイナル"], ["F", "ファイナル"]];

export function viewStandings() {
  const view = state.standingsView;
  const seasons = standingSeasons();
  const scope = seasons.length && ["past", "champions"].includes(view.scope) ? view.scope : "current";
  const setView = patch => set({ standingsView: { ...view, ...patch } });

  const controls = h("div", { class: "controls" },
    chipRow([["current", `今季（${state.data.season}）`], ["past", "シーズン別"], ["champions", "歴代1位"]], scope, v => setView({ scope: v })),
    scope === "past" ? chipRow(seasons.map(s => [s, s]), pickSeason(seasons, view.season), v => setView({ season: v })) : null);

  if (scope === "past") return [controls, pastSeason(pickSeason(seasons, view.season))];
  if (scope === "champions") return [controls, champions(seasons, s => setView({ scope: "past", season: s }))];
  return [controls, current()];
}

function pickSeason(seasons, s) { return seasons.includes(s) ? s : seasons[0]; }

// 右側の列の切り替え（標準／ボーダー／着順）
const COLS = {
  standard: { label: "標準", head: ["差", "試合"], cells: r => [
    h("td", { class: "sub" }, r.diff == null ? "―" : pt(r.diff)),
    h("td", { class: "sub" }, `${r.games}/${r.totalGames}`)] },
  border: { label: "ボーダー", head: ["ボーダー", ["必要", h("br"), "トップ"]], cells: (r, x) => [
    h("td", { class: "border " + ptClass(x.border[r.team]) }, signed(x.border[r.team])),
    needCell(x.need[r.team])] },
  placements: { label: "着順", head: ["1着", "2着", "3着", "4着"], cells: (r, x) =>
    (x.places[r.team] ?? [0, 0, 0, 0]).map(n => h("td", { class: "sub place" }, n)) },
  odds: { label: "確率", head: ["進出", "1位"], cells: (r, x) => {
    const o = x.odds().teams[r.team] ?? { semi: 0, first: 0 };
    const left = x.odds().left;
    return [h("td", { class: "prob " + (o.semi >= 0.5 ? "hi" : "lo") }, oddsLabel(o.semi, left)),
      h("td", { class: "prob sub" }, oddsLabel(o.first, left))];
  } },
};
// 「残り○半荘のうちトップ○回」。残りより多ければ届かない計算
function needCell(n) {
  if (!n || !n.left) return h("td", { class: "sub" }, "―");
  if (n.need > n.left) return h("td", { class: "sub need" }, "届かず");
  return h("td", { class: "sub need" }, h("b", {}, n.need), h("small", {}, `/${n.left}`));
}
function signed(v) { return v == null ? "―" : v > 0 ? `+${v.toFixed(1)}` : v < 0 ? pt(v) : "0.0"; }

function current() {
  const key = COLS[state.standingsCols] ? state.standingsCols : "standard";
  const cols = COLS[key];
  const extra = { border: borderDiffs(), places: teamPlacements(), need: topsNeeded(), odds: raceOdds };
  const table = h("table", { class: "standings cols-" + key },
    h("thead", {}, h("tr", {}, h("th", {}, ""), h("th", {}, "チーム"), h("th", {}, "ポイント"), cols.head.map(t => h("th", {}, t)))),
    h("tbody", {}, state.data.standings.map(r => h("tr", { class: (r.rank === SEMIFINAL_SPOTS + 1 ? "is-cut " : "") + (r.team === state.fav ? "is-fav" : ""), style: "cursor:pointer", onclick: () => actions.openTeam(r.team) },
      h("td", { class: "rank" + (r.rank === 1 ? " rank-1" : "") }, r.rank),
      h("td", { class: "team" }, teamShort(r.team)),
      h("td", { class: "pts " + ptClass(r.points) }, pt(r.points)),
      cols.cells(r, extra)))));
  const colNote = {
    standard: "差は1つ上のチームとのポイント差です。",
    border: (avg => `ボーダー差は、1〜6位は7位との差（リード）、7位以下は6位との差（届くまで）です。必要トップ（例: 14/46）は、残り46半荘のうちトップを14回取れば6位以内に入れる、という目安です（相手チームはこの先±0、トップは平均+${avg.top.toFixed(1)}、2〜4着は平均${pt(avg.other)}として計算。平均は2018-19からの通算成績）。`)(placementAverages()),
    placements: "着順は今季の試合結果から数えています。試合結果の反映が順位表より少し遅れる間は、試合数と1試合ずれることがあります。",
    odds: (o => `進出はセミファイナルに進む確率、1位はレギュラーシーズンを1位で終える確率です。残り${o.left}半荘を日程どおりに${o.runs.toLocaleString("ja-JP")}回シミュレーションして計算しています（全チーム同じ強さとみなし、着順ごとのポイントは今季の実際の結果から選ぶ）。計算し直すたびに0.5%ほどぶれることがあります。`)(raceOdds()),
  }[key];
  return [
    sectionTitle("チーム順位（レギュラーシーズン）"),
    progressLine(),
    chipRow(Object.entries(COLS).map(([k, c]) => [k, c.label]), key, v => set({ standingsCols: v })),
    h("section", { class: "card" }, table),
    note(`破線より上の6チームがセミファイナル進出圏。${colNote}チームをタップすると所属選手の成績と過去シーズンの結果が見られます。`),
    sectionTitle("ポイント推移"),
    h("section", { class: "card chart-card" }, h("div", { id: "chart" }), h("div", { class: "legend", id: "legend" })),
    note("チーム名をタップすると最大3チームまで色付きで比較できます（もう一度タップで外せます。全部外すと色付けなし）。グラフをなぞると各日の全チームのポイントが見られます。"),
  ];
}

// 順位表に今日のどの半荘まで入っているか
// 例: 「9/29（火） 1卓目 第1回戦まで反映・2卓目 未反映」「✓ 9/29（火）の全試合を反映済み」
function progressLine() {
  const p = standingsProgress();
  if (!p) return null;
  if (p.tables.every(t => t.reflected === 2 && !t.checking)) {
    return h("div", { class: "asof" }, h("span", { class: "asof__main" }, `${dayLabel(p.day)}の全試合を反映済み`));
  }
  const status = t => (t.reflected > 0 ? `第${t.reflected}回戦まで反映` : "未反映") + (t.checking ? "（確認中）" : "");
  const statuses = p.tables.map(status);
  let main;
  if (p.single) main = statuses[0];
  else if (new Set(statuses).size === 1) main = `${p.tables.map(t => `${t.no}卓目`).join("・")}とも${statuses[0]}`;
  else main = p.tables.map((t, i) => `${t.no}卓目 ${statuses[i]}`).join("・");
  const sub = p.tables.some(t => t.reflected > 0)
    ? "半荘が終わると数分〜30分ほどで順位とポイントが更新されます"
    : p.prevDay ? `${dayLabel(p.prevDay)}終了時点の順位です` : "開幕前の順位です";
  return h("div", { class: "asof asof--pending" },
    h("span", { class: "asof__main" }, `${dayLabel(p.day)} ${main}`),
    h("span", { class: "asof__sub" }, sub));
}

// 過去シーズンの表の右側の列（今季の COLS と同じ切り替え）
const PAST_COLS = {
  standard: { head: ["差", "半荘"], cells: r => [
    h("td", { class: "sub" }, r.diff == null ? "―" : pt(r.diff)),
    h("td", { class: "sub" }, r.games ?? "―")] },
  border: { head: r => [r.champion ? "優勝差" : "ボーダー", "半荘"], cells: r => [
    h("td", { class: "border " + ptClass(r.border) }, signed(r.border)),
    h("td", { class: "sub" }, r.games ?? "―")] },
  placements: { head: ["1着", "2着", "3着", "4着"], cells: r =>
    [1, 2, 3, 4].map(k => h("td", { class: "sub place" }, r.places ? r.places["r" + k] : "―")) },
};

// 1ステージの最終順位。cutAfter: 次のステージに進んだチーム数（その下に破線）
function stageTable(rows, { cutAfter, champion, places, key }) {
  const cols = PAST_COLS[key];
  const list = rows.map((r, i) => {
    // ボーダー差: 圏内は圏外の1位との差、圏外は圏内の最下位との差。ファイナルは優勝チームとの差
    const border = cutAfter ? r.points - (i < cutAfter ? rows[cutAfter] : rows[cutAfter - 1]).points
      : champion && i > 0 ? r.points - rows[0].points : null;
    const p = places[r.team];
    return { ...r, diff: i ? Math.round((rows[i - 1].points - r.points) * 10) / 10 : null,
      border: border == null ? null : Math.round(border * 10) / 10, games: p?.games, places: p, champion };
  });
  const head = typeof cols.head === "function" ? cols.head({ champion }) : cols.head;
  return h("section", { class: "card" }, h("table", { class: "standings cols-" + key },
    h("thead", {}, h("tr", {}, h("th", {}, ""), h("th", {}, "チーム"), h("th", {}, "ポイント"), head.map(t => h("th", {}, t)))),
    h("tbody", {}, list.map((r, i) => h("tr", {
      class: (cutAfter && i === cutAfter ? "is-cut " : "") + (r.team === state.fav ? "is-fav" : ""),
      style: "cursor:pointer", onclick: () => actions.openTeam(r.team),
    },
      h("td", { class: "rank" + (i === 0 ? " rank-1" : "") }, i + 1),
      h("td", { class: "team" }, teamShort(r.team), champion && i === 0 ? h("span", { class: "title-badge" }, "優勝") : null),
      h("td", { class: "pts " + ptClass(r.points) }, pt(r.points)),
      cols.cells(r))))));
}

function pastSeason(season) {
  const st = state.history.standings[season];
  const key = PAST_COLS[state.standingsCols] ? state.standingsCols : "standard";
  // 確率は今季だけ（過去シーズンは結果が決まっている）
  const out = [chipRow(Object.entries(COLS).filter(([k]) => PAST_COLS[k]).map(([k, c]) => [k, c.label]), key, v => set({ standingsCols: v }))];
  for (const [stage, label] of STAGES) {
    const rows = st[stage];
    if (!rows?.length) continue;
    const next = stage === "R" ? (st.SF ?? st.F) : stage === "SF" ? st.F : null;
    out.push(sectionTitle(label), stageTable(rows, { cutAfter: next?.length, champion: stage === "F", places: stagePlacements(season, stage), key }));
  }
  out.push(note({
    standard: "差は1つ上のチームとのポイント差、半荘はそのステージで戦った半荘数です。",
    border: "ボーダー差は、進出圏内は圏外の1位との差（リード）、圏外は圏内の最下位との差（届かなかった分）です。ファイナルは優勝チームとの差です。",
    placements: "着順はそのステージで戦った半荘だけを数えています（各選手の成績をチームごとに合計）。",
  }[key]));
  out.push(note(`破線より上のチームが次のステージに進出。セミファイナルはレギュラーシーズンの半分、ファイナルはセミファイナルの半分のポイントを持ち越した最終ポイントです${st.SF ? "" : "（このシーズンはセミファイナルがなく、ファイナルはレギュラーシーズンの半分を持ち越し）"}。`),
    sourceNote(["teams"]));
  return out;
}

function champions(seasons, openSeason) {
  const first = (st, stage) => st[stage]?.[0]?.team;
  const cell = team => team
    ? h("td", { class: "team" + (team === state.fav ? " is-fav-text" : "") }, teamShort(team))
    : h("td", { class: "muted" }, "―");
  return [
    sectionTitle("各ステージの1位"),
    h("section", { class: "card" }, h("table", { class: "standings champions" },
      h("thead", {}, h("tr", {}, h("th", {}, "シーズン"), h("th", {}, "レギュラー"), h("th", {}, "セミF"), h("th", {}, "ファイナル"))),
      h("tbody", {}, seasons.map(s => {
        const st = state.history.standings[s];
        return h("tr", { ...pressable(() => openSeason(s)), style: "cursor:pointer" },
          h("td", { class: "season" }, s), cell(first(st, "R")), cell(first(st, "SF")), cell(first(st, "F")));
      })))),
    note("ファイナル1位がそのシーズンの優勝です。シーズンをタップすると、そのシーズンの順位が見られます。2018-19はセミファイナルがありません。"),
    sourceNote(["teams"]),
  ];
}

export function afterStandings() {
  const wrap = document.getElementById("chart");
  if (wrap) drawProgression(wrap, document.getElementById("legend"));
}
