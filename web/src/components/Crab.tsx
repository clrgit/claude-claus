import { useState, type ReactElement } from 'react';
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

const GREETINGS = [
  'Fresh session, clean claws. What are we building?',
  'All clear! I promise not to pinch your code.',
  "Scuttling at the ready. What's on your mind?",
  'A blank slate. My favourite kind of beach.',
  'No context, no worries. Tell me everything.',
  'Shell yeah, a new session!',
  "I'm all ears. Well, all claws. Same thing.",
  "Feeling crabby? Let's fix that bug together.",
  'Ready to scuttle sideways into your codebase.',
  "Tide's out, memory's empty. Let's make waves.",
];

/** The empty conversation: a big crab and a little greeting, picked fresh each time it appears. */
export function Welcome() {
  const [msg] = useState(() => GREETINGS[Math.floor(Math.random() * GREETINGS.length)]);
  return (
    <div className="welcome">
      <span className="welcome-crab"><Crab size={56} /></span>
      <div className="welcome-msg">{msg}</div>
    </div>
  );
}
