// SPDX-License-Identifier: NGPL
// Derived from NetHack 3.6.7, copyright 1985-2023 Stichting Mathematisch Centrum
// and M. Stephenson. Changed for WebHack, October 2026. See LICENSE.txt and NOTICE.txt.

/**
 * Status Window Component for WebHack
 * 
 * Implements NetHack's status display system (botl.c) as a modern React component.
 * Shows player status in traditional two-line format or enhanced web layout.
 */

import React, { useEffect, useState } from 'react';
import { StatusData, StatusLineConfig } from '../../types/status.js';
import { statusWindowManager } from '../../systems/statusWindowManager.js';
import { Color, GraphicsUtils } from '../../types/graphics.js';
import './StatusWindow.css';

interface StatusWindowProps {
    config?: Partial<StatusLineConfig>;
    className?: string;
    onStatusUpdate?: (status: StatusData) => void;
    /** hilite_status: field -> color (NetHack color index) and attribute */
    hilites?: Record<string, { color?: number; attr?: string }>;
}

export const StatusWindow: React.FC<StatusWindowProps> = ({
    config = {},
    className = '',
    onStatusUpdate,
    hilites
}) => {
    const [statusData, setStatusData] = useState<StatusData | null>(null);
    const [highlightFields, setHighlightFields] = useState<Set<string>>(new Set());
    const [currentConfig, setCurrentConfig] = useState(config);

    useEffect(() => {
        // Initialize status window manager
        statusWindowManager.initialize(config);
        setCurrentConfig(config);

        // Subscribe to status updates
        const unsubscribe = statusWindowManager.subscribe((data: StatusData) => {
            setStatusData(data);
            onStatusUpdate?.(data);
        });

        // Subscribe to highlight changes
        const unsubscribeHighlights = statusWindowManager.subscribeToHighlights((fields: string[]) => {
            setHighlightFields(new Set(fields));
        });

        // Request initial status update
        statusWindowManager.updateStatus();

        return () => {
            unsubscribe();
            unsubscribeHighlights();
        };
    }, [config, onStatusUpdate]);

    if (!statusData) {
        return null;
    }

    const formatStrength = (str: number, strPercent?: number): string => {
        if (str > 18) {
            if (str > 118) {
                return `${str - 100}`;
            } else if (str < 118) {
                return `18/${String(str - 18).padStart(2, '0')}`;
            } else {
                return "18/**";
            }
        } else if (str === 18 && strPercent !== undefined) {
            if (strPercent === 100) {
                return "18/**";
            } else {
                return `18/${String(strPercent).padStart(2, '0')}`;
            }
        }
        return str.toString();
    };

    const getFieldClass = (field: string): string => {
        const classes = ['status-field'];
        if (highlightFields.has(field)) {
            classes.push('highlighted');
        }
        return classes.join(' ');
    };

    const renderTwoLineStatus = () => {
        // botl.c: each field, so hilite_status can color it
        const seg = (field: string, text: string) => ({ field, text });
        const line1Name = `${statusData.name.slice(0, 10)} the ${statusData.rank}`;
        const line1 = [
            seg('title', line1Name),
            seg('', ' '.repeat(Math.max(0, 25 - line1Name.length))),
            seg('strength', `St:${formatStrength(statusData.strength, statusData.strengthPercent)}`), seg('', ' '),
            seg('dexterity', `Dx:${statusData.dexterity}`), seg('', ' '),
            seg('constitution', `Co:${statusData.constitution}`), seg('', ' '),
            seg('intelligence', `In:${statusData.intelligence}`), seg('', ' '),
            seg('wisdom', `Wi:${statusData.wisdom}`), seg('', ' '),
            seg('charisma', `Ch:${statusData.charisma}`), seg('', '  '),
            seg('alignment', statusData.alignment),
            ...(statusData.score !== undefined ? [seg('', ' '), seg('score', `S:${statusData.score}`)] : [])
        ];
        // botl.c: "Xp:level/points" with showexp, "Exp:level" without
        const conditions = statusData.conditions.filter(c => c.temporary || c.timeout !== undefined);
        const line2: Array<{ field: string; text: string }> = [
            seg('dungeon-level', statusData.dungeonLevel), seg('', ' '),
            seg('gold', `$:${statusData.gold}`), seg('', ' '),
            seg('hitpoints', `HP:${statusData.hitPoints}`), seg('hitpoints-max', `(${statusData.maxHitPoints})`), seg('', ' '),
            seg('power', `Pw:${statusData.power}`), seg('power-max', `(${statusData.maxPower})`), seg('', ' '),
            seg('armor-class', `AC:${statusData.armorClass}`), seg('', ' '),
            currentConfig.showExp
                ? seg('experience-level', `Xp:${statusData.level}/${statusData.experience}`)
                : seg('experience-level', `Exp:${statusData.level}`)
        ];
        if (statusData.time) line2.push(seg('', ' '), seg('time', statusData.time));
        if (statusData.hunger && statusData.hunger !== 'Not Hungry') line2.push(seg('', ' '), seg('hunger', statusData.hunger));
        if (statusData.encumbrance && statusData.encumbrance !== 'Unencumbered') line2.push(seg('', ' '), seg('carrying-capacity', statusData.encumbrance));
        for (const c of conditions) line2.push(seg('', ' '), seg(`condition-${c.name}`, c.display));

        const style = (field: string): React.CSSProperties | undefined => {
            const h = field ? hilites?.[field] : undefined;
            if (!h) return undefined;
            const color = h.color === undefined ? undefined : GraphicsUtils.colorToCSS(h.color === 0 ? Color.DARK_GRAY : h.color === 8 ? Color.GRAY : h.color as Color);
            return h.attr === 'inverse'
                ? { background: color ?? '#ccc', color: '#000' }
                : {
                    color,
                    fontWeight: h.attr === 'bold' ? 'bold' : undefined,
                    opacity: h.attr === 'dim' ? 0.6 : undefined,
                    textDecoration: h.attr === 'underline' ? 'underline' : undefined
                };
        };
        const h = (field: string) => `status-field hl-${field}${hilites?.[field]?.attr === 'blink' ? ' hl-blink' : ''}`;
        const render = (segs: Array<{ field: string; text: string }>) =>
            segs.map((s, i) => (s.field && hilites?.[s.field]
                ? <span key={i} className={h(s.field)} style={style(s.field)}>{s.text}</span>
                : <React.Fragment key={i}>{s.text}</React.Fragment>));

        return (
            <div className="status-two-line">
                <div className={`status-line ${getFieldClass('line1')}`}>
                    {render(line1)}
                </div>
                <div className={`status-line ${getFieldClass('line2')}`}>
                    {render(line2)}
                </div>
            </div>
        );
    };

    const renderEnhancedStatus = () => {
        return (
            <div className="status-enhanced">
                <div className="status-row status-identity">
                    <span className={getFieldClass('name')}>{statusData.name}</span>
                    <span className={getFieldClass('rank')}>{statusData.rank}</span>
                    <span className={getFieldClass('alignment')}>{statusData.alignment}</span>
                    <span className={getFieldClass('dungeon')}>{statusData.dungeonLevel}</span>
                </div>

                <div className="status-row status-attributes">
                    <span className={getFieldClass('strength')}>
                        Str: {formatStrength(statusData.strength, statusData.strengthPercent)}
                    </span>
                    <span className={getFieldClass('dexterity')}>Dex: {statusData.dexterity}</span>
                    <span className={getFieldClass('constitution')}>Con: {statusData.constitution}</span>
                    <span className={getFieldClass('intelligence')}>Int: {statusData.intelligence}</span>
                    <span className={getFieldClass('wisdom')}>Wis: {statusData.wisdom}</span>
                    <span className={getFieldClass('charisma')}>Cha: {statusData.charisma}</span>
                </div>

                <div className="status-row status-vital">
                    <span className={getFieldClass('hitpoints')}>
                        HP: {statusData.hitPoints}/{statusData.maxHitPoints}
                    </span>
                    <span className={getFieldClass('power')}>
                        Pw: {statusData.power}/{statusData.maxPower}
                    </span>
                    <span className={getFieldClass('armorclass')}>AC: {statusData.armorClass}</span>
                    <span className={getFieldClass('gold')}>Gold: {statusData.gold}</span>
                </div>

                <div className="status-row status-progress">
                    <span className={getFieldClass('level')}>Level: {statusData.level}</span>
                    <span className={getFieldClass('experience')}>Exp: {statusData.experience}</span>
                    {statusData.time && (
                        <span className={getFieldClass('time')}>{statusData.time}</span>
                    )}
                    {statusData.score && (
                        <span className={getFieldClass('score')}>Score: {statusData.score}</span>
                    )}
                </div>

                <div className="status-row status-status">
                    <span className={getFieldClass('hunger')}>{statusData.hunger}</span>
                    <span className={getFieldClass('encumbrance')}>{statusData.encumbrance}</span>
                </div>

                {statusData.conditions.length > 0 && (
                    <div className="status-row status-conditions">
                        {statusData.conditions.map((condition, index) => (
                            <span
                                key={`${condition.name}-${index}`}
                                className={`condition severity-${condition.severity} ${getFieldClass(`condition-${condition.name}`)}`}
                            >
                                {condition.display}
                            </span>
                        ))}
                    </div>
                )}
            </div>
        );
    };

    return (
        <div className={`status-window ${className}`}>
            {currentConfig.style === 'tty' ? renderTwoLineStatus() : renderEnhancedStatus()}
        </div>
    );
};

export default StatusWindow;
