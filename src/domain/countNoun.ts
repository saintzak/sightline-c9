/** "1 duel", "3 duels": the count with its noun in the right number. */
export function countNoun(count: number, noun: string): string {
  return `${count} ${noun}${count === 1 ? "" : "s"}`;
}
