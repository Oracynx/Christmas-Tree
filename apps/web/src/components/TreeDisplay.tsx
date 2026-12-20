import type { CSSProperties } from 'react';
import { ornamentForSlot } from '@gift-tree/core';
import { TreeArt } from './TreeArt';
import { OrnamentArt } from './OrnamentArt';

interface TreeDisplayProps {
  /** Deterministic seed so the demo ornaments stay put between renders. */
  seed: string;
  /** Ornament slot indices (0–47) from the core layout. */
  slots: readonly number[];
  className?: string;
  treeAlt?: string;
}

/** A decorative tree with a few fixed ornaments, used on the auth / create pages. */
export function TreeDisplay({ seed, slots, className = '', treeAlt }: TreeDisplayProps) {
  const ornaments = slots.map((slot) => ornamentForSlot(slot, seed, `${seed}-${slot}`));
  return (
    <div className={`tree-display ${className}`.trim()}>
      <span className="tree-display__glow" aria-hidden="true" />
      <TreeArt className="tree-display__tree" {...(treeAlt ? { alt: treeAlt } : {})} />
      <div className="tree-display__ornaments" aria-hidden="true">
        {ornaments.map((ornament, index) => (
          <span
            key={ornament.id}
            className="tree-display__ornament"
            style={
              {
                left: `${ornament.x}%`,
                top: `${ornament.y}%`,
                '--rot': `${ornament.rotation}deg`,
                '--scale': ornament.scale,
                '--i': index,
              } as CSSProperties
            }
          >
            <OrnamentArt shape={ornament.shape} color={ornament.color} size={40} eager />
          </span>
        ))}
      </div>
    </div>
  );
}
