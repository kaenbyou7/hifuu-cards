export async function copySerialToClipboard(code: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(code);
    return true;
  } catch {
    // The visible code remains selectable when clipboard permissions are unavailable.
    return false;
  }
}
