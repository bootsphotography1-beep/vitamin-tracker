/** Cross-platform file export bridge: native iOS `UIActivityViewController`
 *  via Capacitor `MikeShare` plugin, Web Share API files, or Blob `<a download>`. */

export interface NativeSharePlugin {
  shareFile(options: { filename: string; mimeType: string; content: string }): Promise<{ shared?: boolean }>;
}

function nativeSharePlugin(): NativeSharePlugin | null {
  if (typeof window === "undefined") return null;
  const plugins = (window as unknown as { Capacitor?: { Plugins?: Record<string, unknown> } }).Capacitor?.Plugins;
  const plugin = plugins?.MikeShare as NativeSharePlugin | undefined;
  return plugin && typeof plugin.shareFile === "function" ? plugin : null;
}

export async function exportTextFile(
  filename: string,
  mimeType: string,
  content: string,
): Promise<"native-share" | "web-share" | "download"> {
  const native = nativeSharePlugin();
  if (native) {
    await native.shareFile({ filename, mimeType, content });
    return "native-share";
  }

  const blob = new Blob([content], { type: mimeType });
  if (typeof File !== "undefined" && typeof navigator !== "undefined" && typeof navigator.share === "function") {
    try {
      const file = new File([blob], filename, { type: mimeType });
      if (!navigator.canShare || navigator.canShare({ files: [file] })) {
        await navigator.share({ files: [file], title: filename });
        return "web-share";
      }
    } catch (error) {
      if (error instanceof DOMException && error.name === "AbortError") {
        throw error;
      }
      // Fall through to browser download
    }
  }

  const url = URL.createObjectURL(blob);
  try {
    const link = document.createElement("a");
    link.href = url;
    link.download = filename;
    link.rel = "noopener";
    document.body.appendChild(link);
    link.click();
    link.remove();
  } finally {
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
  return "download";
}
