import React from "react";
import classnames from "classnames";
import { RankIndicator } from "@/gui/screen/mainMenu/lobby/component/RankIndicator";
import { WolGameReportResult } from "@/network/WolGameReport";
interface ScoreTableProps {
    game: any;
    singlePlayer: boolean;
    tournament: boolean;
    localPlayer: any;
    gameReport?: any;
    strings: any;
    /** Games ended since the page loaded (TXT_GAME), the first game being 1. */
    gameNumber?: number;
}
export interface ScoreRowView {
    key: string;
    name: string;
    color?: string;
    kills: number;
    losses: number;
    built: number;
    score: number;
    local: boolean;
    defeated: boolean;
    player: any;
}
export interface ScoreView {
    gameLabel: string;
    timeLabel: string;
    columns: { className: string; label: string }[];
    rows: ScoreRowView[];
}
// Retail clamps the elapsed seconds so the hours stay two digits (c:381411).
const MAX_HEADER_SECONDS = 99 * 3600 + 59 * 60 + 59;
/** The score screen's header strings, columns and rows (retail MPScore dialog 264). Pure: no DOM. */
export function buildScoreView({ game, localPlayer, strings, gameNumber = 0 }: {
    game: any;
    localPlayer: any;
    strings: any;
    gameNumber?: number;
}): ScoreView {
    const seconds = Math.min(MAX_HEADER_SECONDS, Math.max(0, Math.floor(game.currentTime / 1000 / (game.speed?.value ?? 1))));
    const rows = game
        .getNonNeutralPlayers()
        .filter((player: any) => !player.isObserver || player.defeated)
        // Game.finalizeScores() (end and quit paths) sets finalScore, the score with retail's dialog bonus (MPScore 0x5C98A0).
        .sort((a: any, b: any) => b.finalScore - a.finalScore)
        .map((player: any): ScoreRowView => ({
            key: player.name,
            name: player.isAi ? strings.get("TXT_COMPUTER") : player.name,
            color: typeof player.color === "string" ? player.color : player.color?.asHexString?.(),
            kills: player.getUnitsKilled ? player.getUnitsKilled() : player.unitsKilled,
            losses: player.getUnitsLost ? player.getUnitsLost() : (player.unitsLost ?? player.buildingsKilled),
            built: player.getScoredBuilt ? player.getScoredBuilt() : 0,
            score: player.finalScore,
            local: player === localPlayer,
            defeated: !!player.defeated,
            player,
        }));
    return {
        gameLabel: strings.get("TXT_GAME", gameNumber),
        timeLabel: strings.get("TXT_TIME_FORMAT_HOURS", Math.floor(seconds / 3600), Math.floor(seconds / 60) % 60, seconds % 60),
        columns: [
            { className: "player-col", label: strings.get("GUI:Player") },
            { className: "kills-col", label: strings.get("GUI:Kills") },
            { className: "losses-col", label: strings.get("GUI:Losses") },
            { className: "built-col", label: strings.get("GUI:Built") },
            { className: "score-col", label: strings.get("GUI:Score") },
        ],
        rows,
    };
}
export const ScoreTable: React.FC<ScoreTableProps> = ({ game, singlePlayer, tournament, localPlayer, gameReport, strings, gameNumber, }) => {
    const view = buildScoreView({ game, localPlayer, strings, gameNumber });
    // The result block is a port feature for tournament games: it waits for the server report, then shows it. Retail has none.
    const showReport = tournament && gameReport;
    const localPlayerReport = gameReport?.players.find((player: any) => player.name.toLowerCase() === localPlayer.name.toLowerCase());
    const resultType = localPlayerReport?.resultType;
    return React.createElement("div", { className: "score-wrapper" }, tournament &&
        React.createElement("div", { className: "score-title" }, showReport && React.createElement("div", { className: "game-result" }, resultType === WolGameReportResult.Win
            ? strings.get("gui:gameresultvictory")
            : resultType === WolGameReportResult.Draw
                ? strings.get("gui:gameresultdraw")
                : resultType === WolGameReportResult.Loss
                    ? strings.get("gui:gameresultdefeat")
                    : ""), !gameReport &&
            React.createElement("div", { className: "pending-results" }, strings.get("gui:gameresultwaiting")), localPlayerReport?.points &&
            React.createElement("div", { className: "points-gain" }, (localPlayerReport.points > 0 ? "+" : "") + localPlayerReport.points)),
        React.createElement("div", { className: "score-header" },
            React.createElement("span", { className: "game-number" }, view.gameLabel),
            React.createElement("span", { className: "game-time" }, view.timeLabel)),
        React.createElement("div", { className: "score-table-wrapper" }, React.createElement("table", { className: "score-table" }, React.createElement("thead", null, React.createElement("tr", null, view.columns.map((column) => React.createElement("th", { key: column.className, className: column.className }, column.label)), showReport && React.createElement("th", { className: "rank-col" }, "Rank"))), React.createElement("tbody", null, view.rows.map((row) => {
        const playerReport = gameReport?.players.find((p: any) => p.name.toLowerCase() === row.key.toLowerCase());
        return React.createElement("tr", {
            key: row.key,
            className: classnames({
                "local-player": row.local,
                defeated: row.defeated,
            }),
            style: { color: row.color },
        }, React.createElement("td", { className: "player-col" }, row.name), React.createElement("td", { className: "kills-col" }, row.kills), React.createElement("td", { className: "losses-col" }, row.losses), React.createElement("td", { className: "built-col" }, row.built), React.createElement("td", { className: "score-col" }, row.score), showReport &&
            React.createElement("td", { className: "rank-col" }, playerReport &&
                React.createElement(RankIndicator, {
                    playerProfile: {
                        name: row.key,
                        rankType: playerReport.rank,
                    },
                    strings: strings,
                })));
    })))));
};
