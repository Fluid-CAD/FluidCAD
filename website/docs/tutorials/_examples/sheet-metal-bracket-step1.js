import { sketch, line, circle, origin, xAxis, yAxis } from "fluidcad/core";
import { coincident, horizontal, vertical, distance, diameter } from "fluidcad/constraints";
import { sheetMetal, tab, flange, cutout, hem } from "fluidcad/sheet-metal";

// 1. The rules: every wall of the part is a 2 mm sheet.
sheetMetal(2);
