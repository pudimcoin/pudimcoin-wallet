interface MnemonicGridProps {
  words: string[];
}

export function MnemonicGrid({ words }: MnemonicGridProps) {
  return (
    <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
      {words.map((word, idx) => (
        <div
          key={`${idx}-${word}`}
          className="flex items-center gap-2 rounded-xl border border-amber-200 bg-amber-50/70 px-3 py-2 text-sm dark:border-amber-800/70 dark:bg-amber-950/40"
        >
          <span className="w-5 text-xs font-medium text-amber-700/80 dark:text-amber-400/80">{idx + 1}.</span>
          <span className="font-mono font-semibold text-stone-900 dark:text-stone-100">{word}</span>
        </div>
      ))}
    </div>
  );
}
