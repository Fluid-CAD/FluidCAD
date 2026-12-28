// The hem option fields its create and its edit both send. Not part of the
// client's surface.

import type { HemOptionValues } from '../sheet-metal';

/** The option fields a hem create and edit both send. */
export function hemOptionFields(options: HemOptionValues) {
  return {
    type: options.type,
    gap: options.gap,
    radius: options.radius,
    angle: options.angle,
    flip: options.flip,
    position: options.position,
    kFactor: options.kFactor,
    placement: options.placement,
    relief: options.relief,
    miter: options.miter,
    newVariables: options.newVariables,
  };
}
