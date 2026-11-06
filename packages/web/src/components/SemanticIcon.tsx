import type { SemanticEmojiKey } from "@vivarium/schema";
import { useState } from "react";
import { usePlugins } from "../plugins/PluginContext";

type Props = {
  semanticKey: SemanticEmojiKey;
  className?: string;
  alt?: string;
};

export function SemanticIcon({ semanticKey, className, alt }: Props) {
  const { resolveEmojiUrl, resolveEmojiGlyph } = usePlugins();
  const url = resolveEmojiUrl(semanticKey);
  const [failedUrl, setFailedUrl] = useState<string | null>(null);
  if (url && failedUrl !== url) {
    return <img src={url} alt={alt ?? semanticKey} className={className ?? "semantic-icon"} onError={() => setFailedUrl(url)} />;
  }
  return (
    <span className={className ?? "semantic-icon semantic-icon--glyph"} aria-hidden>
      {resolveEmojiGlyph(semanticKey)}
    </span>
  );
}
