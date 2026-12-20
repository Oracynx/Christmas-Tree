import type { CSSProperties } from 'react';
import { Check } from 'lucide-react';
import type { OrnamentView } from '@gift-tree/core';
import { TreeArt } from '../../components/TreeArt';
import { OrnamentArt } from '../../components/OrnamentArt';

interface TreeStageProps {
  ornaments: OrnamentView[];
  isOwner: boolean;
  unlocked: boolean;
  openingId: string | null;
  revealingId: string | null;
  freshId: string | null;
  onOrnamentClick: (ornament: OrnamentView, index: number) => void;
}

/**
 * The tree stage: original tree artwork with each wish as a hand-placed ornament button.
 * Ornament geometry comes straight from the server / core layout (`x`, `y`, `rotation`, `scale`).
 */
export function TreeStage({
  ornaments,
  isOwner,
  unlocked,
  openingId,
  revealingId,
  freshId,
  onOrnamentClick,
}: TreeStageProps) {
  const ownerUnlocked = isOwner && unlocked;

  return (
    <div className="tree-stage-wrap">
      <div
        className={`tree-stage ${revealingId ? 'is-revealing' : ''} ${ornaments.length === 0 ? 'is-empty' : ''}`.trim()}
        data-testid="tree-stage"
        data-unlocked={unlocked ? 'true' : 'false'}
        data-owner={isOwner ? 'true' : 'false'}
      >
        <span className="tree-stage__glow" aria-hidden="true" />
        <span className="tree-stage__stars" aria-hidden="true" />
        <span className="tree-stage__ground" aria-hidden="true" />
        <TreeArt className="tree-stage__tree" />
        <div className="tree-stage__ornaments">
          {ornaments.map((ornament, index) => {
            const opened = Boolean(ornament.opened);
            const isOpening = openingId === ornament.id;
            const isRevealing = revealingId === ornament.id;
            const isFresh = freshId === ornament.id;
            // Trees are no longer capped at 48 wishes: the first 48 keep the original
            // base slots, extra wishes sit on smaller layers around them (scale 0.40–0.60).
            // Extras get a compact hit target on top so they never swallow the centre
            // of a base ornament's 44px touch target.
            const isExtra = index >= 48 || ornament.scale <= 0.72;
            const classes = [
              'ornament',
              isExtra ? 'is-extra' : '',
              opened ? 'is-opened' : 'is-unopened',
              ownerUnlocked ? 'is-invitable' : '',
              isOpening ? 'is-opening' : '',
              isRevealing ? 'is-revealing' : '',
              isFresh ? 'is-fresh' : '',
            ]
              .filter(Boolean)
              .join(' ');

            let label: string;
            if (isOwner) {
              if (!unlocked) label = `第 ${index + 1} 颗祝福，还没到揭晓时间`;
              else if (opened) label = `重读第 ${index + 1} 颗祝福`;
              else label = `拆开第 ${index + 1} 颗祝福`;
            } else {
              label = unlocked ? `第 ${index + 1} 颗祝福，已封存` : `第 ${index + 1} 颗祝福`;
            }

            return (
              <button
                key={ornament.id}
                type="button"
                className={classes}
                style={
                  {
                    left: `${ornament.x}%`,
                    top: `${ornament.y}%`,
                    '--rot': `${ornament.rotation}deg`,
                    '--scale': ornament.scale,
                    '--i': index,
                  } as CSSProperties
                }
                onClick={() => onOrnamentClick(ornament, index)}
                aria-label={label}
                title={label}
                data-testid="ornament"
                data-ornament-id={ornament.id}
                data-opened={opened ? 'true' : 'false'}
                data-extra={isExtra ? 'true' : 'false'}
              >
                <span className="ornament__swing">
                  <OrnamentArt shape={ornament.shape} color={ornament.color} size={48} eager />
                </span>
                {opened ? (
                  <span className="ornament__badge" aria-hidden="true">
                    <Check size={11} strokeWidth={3.2} />
                  </span>
                ) : null}
                {isOpening ? <span className="ornament__spinner" aria-hidden="true" /> : null}
                {isRevealing ? <span className="ornament__burst" aria-hidden="true" /> : null}
                {isExtra ? <span className="ornament__hit" aria-hidden="true" /> : null}
              </button>
            );
          })}
        </div>
        <span className={`tree-stage__flash ${revealingId ? 'is-active' : ''}`.trim()} aria-hidden="true" />
      </div>
    </div>
  );
}
