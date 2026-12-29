import React, { useState, useEffect } from 'react';
import { CountryIcon } from '@/gui/component/CountryIcon';
import { OBS_COUNTRY_NAME } from '@/game/gameopts/constants';
import { RECIPIENT_ALL, RECIPIENT_TEAM } from '@/network/gservConfig';
import { Chat } from '@/gui/component/Chat';
import { LAN_LAG_DIALOG_MILLIS, LAN_PEER_TIMEOUT_MILLIS, LanConnectionStatus } from '@/network/lan/LanPeerTimeout';
interface Color {
    asHexString(): string;
}
interface Country {
    name: string;
}
interface Player {
    name: string;
    color: Color;
    country?: Country;
    isAi: boolean;
}
interface ConInfo {
    name: string;
    status: string;
    ping?: number;
    lagAllowanceMillis?: number;
}
interface Strings {
    get(key: string, ...args: any[]): string;
}
interface ChatHistory {
    lastComposeTarget?: {
        value: {
            type: any;
            name: string;
        };
    };
}
interface ConInfoFormProps {
    strings: Strings;
    conInfos?: ConInfo[];
    players: Player[];
    localPlayer: Player;
    messages: any[];
    chatHistory?: ChatHistory;
    onSendMessage: (message: string) => void;
}
// The timeout and the dialog delay are shared with the LAN turn logic (LanPeerTimeout.ts),
// which took its values from this form's former TURN_TIMEOUT_MILLIS (60000) and
// LAG_STATE_THRESH_MILLIS + CON_INFO_THRESH_MILLIS (5000 + 3000).
const PlayerConnectionStatus = LanConnectionStatus;
export const ConInfoForm: React.FC<ConInfoFormProps> = ({ strings, conInfos, players, localPlayer, messages, chatHistory, onSendMessage, }) => {
    const [timeRemaining, setTimeRemaining] = useState(() => Math.floor((LAN_PEER_TIMEOUT_MILLIS - LAN_LAG_DIALOG_MILLIS) / 1000));
    useEffect(() => {
        const interval = setInterval(() => setTimeRemaining(Math.max(0, timeRemaining - 1)), 1000);
        return () => clearInterval(interval);
    }, [timeRemaining]);
    // With infos from the connection, the time allowed is the least allowance of a lagging peer.
    const laggingAllowances = (conInfos ?? [])
        .filter((info) => info.status === PlayerConnectionStatus.Lagging && info.lagAllowanceMillis !== undefined)
        .map((info) => info.lagAllowanceMillis!);
    const timeAllowed = laggingAllowances.length ? Math.floor(Math.min(...laggingAllowances) / 1000) : timeRemaining;
    return (<div className="con-info-form">
      <div className="con-info-form-content">
        <table>
          <thead>
            <tr>
              <th></th>
              <th className="player-name">
                {strings.get("GUI:Player")}
              </th>
              <th className="player-ping">
                {strings.get("GUI:Ping")}
              </th>
              <th className="player-time">
                {strings.get("GUI:Time")}
              </th>
            </tr>
          </thead>
          <tbody>
            {players
            .filter((player) => !player.isAi)
            .map((player) => {
            const conInfo = conInfos?.find((info) => info.name === player.name);
            return (<tr key={player.name} style={{
                    color: player.color.asHexString(),
                    opacity: conInfo &&
                        conInfo.status !== PlayerConnectionStatus.Connected
                        ? 0.5
                        : 1,
                }}>
                    <td>
                      <CountryIcon country={player.country
                    ? player.country.name
                    : OBS_COUNTRY_NAME}/>
                    </td>
                    <td className="player-name">
                      {player.name}
                    </td>
                    <td className="player-ping">
                      <meter value={conInfo?.ping ?? 1000} max={1000} low={150} high={500} optimum={0}/>
                    </td>
                    <td className="player-time">
                      {conInfo
                    ? Math.floor((conInfo.lagAllowanceMillis ?? 0) / 1000)
                    : undefined}
                    </td>
                  </tr>);
        })}
          </tbody>
        </table>
      </div>
      <div className="con-info-form-footer">
        <div className="time-allowed">
          {strings.get("TXT_TIME_ALLOWED", timeAllowed)}
        </div>
        <div className="chat">
          <Chat channelsOnly strings={strings} messages={messages} channels={[RECIPIENT_ALL, RECIPIENT_TEAM] as any} chatHistory={chatHistory} userColors={new Map(players.map((player) => [player.name, player.color.asHexString()]))} localUsername={localPlayer.name} onSendMessage={onSendMessage as any} onCancelMessage={undefined as any}/>
        </div>
      </div>
    </div>);
};
