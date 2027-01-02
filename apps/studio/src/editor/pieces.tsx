import { useEditor } from '../state/editor';
import { pickedColor, pickedPieces, REACHES, recolourPicked, setReach } from '../state/pieces';
import { Segments } from '../ui/kit';
import { ColorRow } from './parts';

const COLORS = ['#ffffff', '#ffd928', '#ff8b12', '#f2382c', '#ff4fa0', '#9b4dff', '#2f7dff', '#35c759', '#1c1b1a'];

/** Letter, word, line, colour or shape: what one tap on traced artwork picks up. */
export function ReachChoice() {
  const reach = useEditor((s) => s.tools.reach);
  return <Segments label="What a tap picks" value={reach} onChange={setReach} options={REACHES} />;
}

/** One colour for what is picked. Its light and dark shades follow. */
export function PieceColor() {
  useEditor((s) => s.history);
  const list = pickedPieces();
  if (!list.length) return null;
  return <ColorRow value={pickedColor(list)} colors={COLORS} onChange={recolourPicked} />;
}
