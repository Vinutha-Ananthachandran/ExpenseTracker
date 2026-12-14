/** "1 day", "3 days". */
export const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;
