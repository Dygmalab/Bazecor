/* Bazecor
 * Copyright (C) 2026  Dygmalab, Inc.
 *
 * This program is free software: you can redistribute it and/or modify it under
 * the terms of the GNU General Public License as published by the Free Software
 * Foundation, version 3.
 *
 * This program is distributed in the hope that it will be useful,
 * but WITHOUT ANY WARRANTY; without even the implied warranty of
 * MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE.  See the
 * GNU General Public License for more details.
 *
 * You should have received a copy of the GNU General Public License
 * along with this program.  If not, see <http://www.gnu.org/licenses/>.
 */

import React from "react";

// Outline of each half of the Raise 2, drawn on one 1201x681 canvas (left half
// on the left). Each side shows its own part of that canvas.
const RAISE2_HALVES = {
  left: {
    d: "M567.423 292V211H541.923V178.5V148.5H529.923V113.5V87.5C527.923 85.5 545.923 88.5 545.923 86V7C545.923 4.33333 544.59 3 541.923 3H59.9233C52.2233 3 45.9233 9.3 45.9233 17V220C45.9233 228.6 43.3234 237 38.4233 244.1L10.5233 284.1C5.3233 291.6 2.72333 300.6 3.02332 309.7L16.9233 663C17.2233 671.5 22.4233 677.1 30.9233 677.1H385.923C394.59 677.1 399.923 672.733 401.923 664L448.923 464C453.923 442.8 461.257 432.2 470.923 432.2H547.923C550.59 432.2 551.923 430.867 551.923 428.2V292H567.423Z",
    box: { x: 0, width: 571 },
  },
  right: {
    d: "M593.923 7C593.923 4.33333 595.257 3 597.923 3H1139.92C1147.62 3 1153.92 9.3 1153.92 17V220C1153.92 228.6 1156.52 237 1161.42 244.1L1189.32 284.1C1194.52 291.6 1197.12 300.6 1196.82 309.7L1182.92 663C1182.62 671.5 1177.42 677.1 1168.92 677.1H757.923C749.257 677.1 743.923 672.733 741.923 664L694.923 464C689.923 442.8 682.59 432.2 672.923 432.2H603.923C601.257 432.2 599.923 430.867 599.923 428.2V304C599.923 302.667 600.59 302 601.923 302H611.923C613.257 302 613.923 301.333 613.923 300V203C613.923 201.667 613.257 201 611.923 201H589.923C588.59 201 587.923 200.333 587.923 199V140C587.923 138.667 587.257 138 585.923 138H576.923C575.59 138 574.923 137.333 574.923 136V99C574.923 97.6667 575.59 97 576.923 97H591.923C593.257 97 593.923 96.3333 593.923 95V7Z",
    box: { x: 572, width: 629 },
  },
};
const CANVAS_HEIGHT = 681;
// Top and bottom of the outlines, which the battery level fills between.
const SHAPE_TOP = 3;
const SHAPE_BOTTOM = 677.1;
// Height the indicator is drawn at, the same as the Defy's.
const DRAWN_HEIGHT = 127;
// The Defy indicator's full level, in its own units (see DefyBatteryIndicator).
const FULL_LEVEL = 115;

interface Raise2BatteryIndicatorSideProps {
  side: "left" | "right";
  batteryStatus: number;
  /** Level as the Defy indicator measures it: 0 to 115. */
  batteryHeight: number;
}

/** One half of the Raise 2 as a battery: its outline, filled from the bottom up to the charge level, with the same
 * status icons as the Defy. */
const Raise2BatteryIndicatorSide = ({ side, batteryStatus, batteryHeight }: Raise2BatteryIndicatorSideProps) => {
  const { d, box } = RAISE2_HALVES[side];
  const maskHash = `${Date.now()}-${(Math.random() + 1).toString(36).substring(0, 7)}-raise2-${side}`;
  const innerMask = `raise2-inner-${maskHash}`;

  const level = batteryStatus === 2 ? 1 : Math.min(Math.max(batteryHeight / FULL_LEVEL, 0), 1);
  const levelHeight = (SHAPE_BOTTOM - SHAPE_TOP) * level;

  return (
    <svg
      className="defy-battery-indicator raise2-battery-indicator"
      width={Math.round((DRAWN_HEIGHT * box.width) / CANVAS_HEIGHT)}
      height={DRAWN_HEIGHT}
      viewBox={`${box.x} 0 ${box.width} ${CANVAS_HEIGHT}`}
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
    >
      {/* The inside of the outline, kept clear of the outline itself by a thin gap, as on the Defy. */}
      <mask id={innerMask} maskUnits="userSpaceOnUse" x={box.x} y="0" width={box.width} height={CANVAS_HEIGHT}>
        <path d={d} fill="white" />
        <path d={d} stroke="black" strokeWidth="11" strokeLinejoin="round" vectorEffect="non-scaling-stroke" />
      </mask>

      <g mask={`url(#${innerMask})`}>
        {batteryStatus === 4 ? (
          <path d={d} className="fillBaseDisconnected" fill="currentColor" opacity="0.3" />
        ) : (
          <>
            <path d={d} className="shapeFill fill-gray-300 dark:fill-gray-600/50" />
            <path d={d} className="shapeIndicator" style={{ fill: "var(--color-status)" }} />
            {batteryStatus === 0 || batteryStatus === 2 ? (
              <rect
                x={box.x}
                y={SHAPE_BOTTOM - levelHeight}
                width={box.width}
                height={levelHeight}
                className="levelIndicator"
                style={{ fill: "var(--color-status)" }}
              />
            ) : (
              ""
            )}
          </>
        )}
      </g>
      <path
        d={d}
        className="shapeStroke"
        strokeWidth="3"
        strokeLinejoin="round"
        vectorEffect="non-scaling-stroke"
        style={{ stroke: "var(--color-stroke)" }}
      />

      {/* Status icons, drawn in the Defy's 99x127 units and centred on this half. */}
      <svg x={box.x} y="0" width={box.width} height={CANVAS_HEIGHT} viewBox="0 0 99 127">
        {batteryStatus === 1 || batteryStatus === 2 ? (
          <path
            className="lightningbattery"
            d="M40.9893 63.989L51.6559 48.1001V60.3223H56.9893L46.3226 77.4334V63.989H40.9893Z"
            fill={batteryStatus === 1 ? "currentColor" : "white"}
            stroke="currentColor"
            strokeWidth="1.2"
          />
        ) : (
          ""
        )}
        {batteryStatus === 3 ? (
          <path
            d="M49.7782 67.6962C49.7782 68.0322 49.5862 68.2002 49.2022 68.2002H46.7542C46.5782 68.2002 46.4582 68.1682 46.3942 68.1042C46.3302 68.0242 46.2982 67.9122 46.2982 67.7682V65.1042C46.2982 64.8482 46.4102 64.7202 46.6342 64.7202H49.4662C49.6742 64.7202 49.7782 64.8322 49.7782 65.0562V67.6962ZM42.6262 54.1122C42.5142 54.0802 42.4502 54.0162 42.4342 53.9202C42.4182 53.8242 42.4262 53.7362 42.4582 53.6562C42.9702 52.5522 43.7382 51.6962 44.7622 51.0882C45.8022 50.4642 47.0182 50.1522 48.4102 50.1522C49.5782 50.1522 50.5862 50.3442 51.4342 50.7282C52.2822 51.0962 52.9382 51.6002 53.4022 52.2402C53.8822 52.8642 54.1222 53.5762 54.1222 54.3762C54.1222 55.1602 53.9542 55.8322 53.6182 56.3922C53.2982 56.9362 52.9062 57.4322 52.4422 57.8802C51.9782 58.3282 51.5062 58.7762 51.0262 59.2242C50.5462 59.6562 50.1382 60.1362 49.8022 60.6642C49.4822 61.1922 49.3222 61.8322 49.3222 62.5842C49.3222 62.6962 49.2822 62.7922 49.2022 62.8722C49.1382 62.9522 49.0422 62.9922 48.9142 62.9922H47.2102C46.9222 62.9922 46.7782 62.8322 46.7782 62.5122C46.7782 61.6482 46.9222 60.9042 47.2102 60.2802C47.4982 59.6402 47.8502 59.0802 48.2662 58.6002C48.6822 58.1202 49.0982 57.6722 49.5142 57.2562C49.9302 56.8242 50.2822 56.4002 50.5702 55.9842C50.8582 55.5522 51.0022 55.0722 51.0022 54.5442C51.0022 53.8722 50.7542 53.3362 50.2582 52.9362C49.7782 52.5362 49.1542 52.3362 48.3862 52.3362C47.9382 52.3362 47.4902 52.4242 47.0422 52.6002C46.6102 52.7762 46.2182 53.0242 45.8662 53.3442C45.5302 53.6642 45.2742 54.0322 45.0982 54.4482C45.0502 54.5442 44.9942 54.6082 44.9302 54.6402C44.8822 54.6562 44.7942 54.6562 44.6662 54.6402L42.6262 54.1122Z"
            fill="#FF6B6B"
          />
        ) : (
          ""
        )}
        {batteryStatus === 4 ? <path d="M101 130L-2 1" stroke="currentColor" className="lineDisconnected" strokeWidth="3" /> : ""}
        {batteryStatus === 255 ? (
          <path
            d="M50.1789 67.6962C50.1789 68.0322 49.9869 68.2002 49.6029 68.2002H47.1549C46.8509 68.2002 46.6989 68.0562 46.6989 67.7682V65.1042C46.6989 64.8482 46.8029 64.7202 47.0109 64.7202H49.8669C50.0749 64.7202 50.1789 64.8322 50.1789 65.0562V67.6962ZM49.4829 62.5842C49.4829 62.7602 49.4349 62.8882 49.3389 62.9682C49.2589 63.0322 49.1229 63.0642 48.9309 63.0642H47.8749C47.6989 63.0642 47.5869 63.0322 47.5389 62.9682C47.4909 62.9042 47.4509 62.7922 47.4189 62.6322L46.6509 50.7762C46.6349 50.6482 46.6589 50.5522 46.7229 50.4882C46.7869 50.4242 46.8669 50.3922 46.9629 50.3922H49.9389C50.1629 50.3922 50.2669 50.5042 50.2509 50.7282L49.4829 62.5842Z"
            fill="#FF6B6B"
          />
        ) : (
          ""
        )}
      </svg>
    </svg>
  );
};

export default Raise2BatteryIndicatorSide;
