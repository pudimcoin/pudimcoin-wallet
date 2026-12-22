interface MnemonicGridProps {
  words: string[];
}

export function MnemonicGrid({ words }: MnemonicGridProps) {
  return (
    <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
      {words.map((word, idx) => (
        <div
          key={`${idx}-${word}`}
          className="flex items-center gap-2 rounded-xl border border-amber-200 bg-amber-50/70 px-3 py-2 text-sm"
        >
          <span className="w-5 text-xs font-medium text-amber-700/80">{idx + 1}.</span>
          <span className="font-mono font-semibold text-stone-900">{word}</span>
        </div>
      ))}
    </div>
  );
}
