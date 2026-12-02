import type { ReactElement } from 'react';
// Pixel-art Claude crab mascot. Each string is a row; '#' = body, 'o' = eye.
const PIXELS = [
  '..#########..',
  '..#o#####o#..',
  '..#o#####o#..',
  '#############',
  '#############',
  '..#########..',
  '..#.#...#.#..',
  '..#.#...#.#..',
];

export function Crab({ size = 18 }: { size?: number }) {
  const w = PIXELS[0].length;
  const h = PIXELS.length;
  const rects: ReactElement[] = [];
  PIXELS.forEach((row, y) =>
    [...row].forEach((c, x) => {
      if (c === '#') rects.push(<rect key={`${x},${y}`} x={x} y={y} width={1.02} height={1.02} fill="currentColor" />);
      else if (c === 'o') rects.push(<rect key={`${x},${y}`} x={x} y={y} width={1.02} height={1.02} fill="#1f1e1d" />);
    }),
  );
  return (
    <svg
      className="crab"
      width={(size * w) / h}
      height={size}
      viewBox={`0 0 ${w} ${h}`}
      shapeRendering="crispEdges"
      aria-hidden="true"
    >
      {rects}
    </svg>
  );
}
