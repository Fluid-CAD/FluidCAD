import { mate, insert, assembly } from 'fluidcad/core';
import { base } from './Base.part.js';
import { toggle } from './Toggle.part.js';
import { cam } from './Cam.part.js';
import { slide } from './Slide.part.js';
import { pin } from './Pin.part.js';
import { contactPlate } from './ContactPlate.part.js';

export const toggleClamp = assembly('Toggle clamp', () => {
    const base1 = insert(base).name('base1').grounded();
    const toggle1 = insert(toggle).name('toggle1').translate(0, 0, 41.786953);
    const cam1 = insert(cam).name('cam1').translate(0, 0, 49.565095);
    const cam2 = insert(cam).name('cam2').translate(0, 0, 62.173771);
    const slide1 = insert(slide).name('slide1').translate(0, 0, 111.612062);
    const pin1 = insert(pin).name('pin1').translate(0, 0, 82.658402);
    const contactPlate1 = insert(contactPlate).name('contactPlate1').translate(0, 0, 77.458239);
    const pin2 = insert(pin).name('pin2').translate(0, 0, 79.370562);
    const pin3 = insert(pin).name('pin3').translate(94.522415, 0, 0);

    mate('revolute', toggle1.connectors.c1, base1.connectors.c2).rotate(180).limits(75, 185);
    mate('revolute', cam1.connectors.c2, toggle1.connectors.c2);
    mate('revolute', cam2.connectors.c2, toggle1.connectors.c3).flip();
    mate('revolute', slide1.connectors.c1, cam2.connectors.c1).flip();
    mate('revolute', slide1.connectors.c2, cam1.connectors.c1);
    mate('slider', slide1.connectors.h1, base1.connectors.c1).flip().rotate(180);
    mate('fastened', pin1.connectors.c1, slide1.connectors.c3);
    mate('fastened', contactPlate1.connectors.c1, slide1.connectors.h1);
    mate('fastened', pin2.connectors.c1, toggle1.connectors.c4);
    mate('fastened', pin3.connectors.c1, base1.connectors.c2);
});
