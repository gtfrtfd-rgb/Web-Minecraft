// Fullscreen mode helpers with vendor-prefixed fallbacks for mobile browsers.

interface VendorDocument extends Document {
  webkitFullscreenElement?: Element | null;
  webkitExitFullscreen?: () => Promise<void> | void;
}

interface VendorElement extends HTMLElement {
  webkitRequestFullscreen?: () => Promise<void> | void;
}

export function fullscreenElement(): Element | null {
  const doc = document as VendorDocument;
  return doc.fullscreenElement ?? doc.webkitFullscreenElement ?? null;
}

export function isFullscreen(): boolean {
  return fullscreenElement() !== null;
}

export async function requestFullscreen(
  target: HTMLElement = document.documentElement,
): Promise<boolean> {
  if (isFullscreen()) return true;
  const element = target as VendorElement;
  try {
    if (typeof element.requestFullscreen === 'function') {
      await element.requestFullscreen();
    } else if (typeof element.webkitRequestFullscreen === 'function') {
      await element.webkitRequestFullscreen();
    } else {
      return false;
    }
  } catch {
    try {
      if (typeof element.webkitRequestFullscreen === 'function') {
        await element.webkitRequestFullscreen();
      } else {
        return false;
      }
    } catch {
      return false;
    }
  }
  return isFullscreen();
}

export async function exitFullscreen(): Promise<void> {
  if (!isFullscreen()) return;
  const doc = document as VendorDocument;
  try {
    if (typeof doc.exitFullscreen === 'function') await doc.exitFullscreen();
    else if (typeof doc.webkitExitFullscreen === 'function') await doc.webkitExitFullscreen();
  } catch {
    /* fullscreen already released */
  }
}

export async function toggleFullscreen(
  target: HTMLElement = document.documentElement,
): Promise<boolean> {
  if (isFullscreen()) {
    await exitFullscreen();
    return false;
  }
  return requestFullscreen(target);
}

export function onFullscreenChange(handler: (active: boolean) => void): () => void {
  const listener = (): void => handler(isFullscreen());
  document.addEventListener('fullscreenchange', listener);
  document.addEventListener('webkitfullscreenchange', listener);
  return () => {
    document.removeEventListener('fullscreenchange', listener);
    document.removeEventListener('webkitfullscreenchange', listener);
  };
}
