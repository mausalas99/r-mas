/** Bed parsing for patientBedSortKey (extracted for complexity budget). */

/**
 * Torre beds are floor-room-bed («4-2-1»); other wards are room-bed («412-1»). Each number is
 * compared on its own, so 4-2-1 sorts after 4-2 and before 4-3, never as room 21.
 */
function numbersSortKey(text) {
  const nums = text.match(/\d+/g);
  if (!nums) return null;
  const [first, second = 0, third = 0] = nums.map(Number);
  return first * 1000 + second + third / 100;
}

export function parseBedLabelSortKey(bedLabel) {
  return numbersSortKey(String(bedLabel || ''));
}

export function parseRoomBedSortKey(cuarto, cama) {
  if (!/\d/.test(String(cuarto || ''))) return null;
  return numbersSortKey(`${cuarto}-${cama || ''}`);
}
