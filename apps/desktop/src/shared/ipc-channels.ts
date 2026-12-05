/**
 * IPC channel registry.
 *
 * A single, explicit allow-list of channels the renderer may invoke. Nothing
 * else is exposed, and no channel is registered dynamically from the renderer.
 * Adding a channel requires adding it here — the main process refuses unknown
 * channels.
 */
export const IpcChannel = {
  /** Show a native desktop notification. */
  NOTIFY: 'desktop:notify',
  /** Trigger the system tray menu action. */
  TRAY_ACTION: 'desktop:tray-action',
  /** Open the external app URL (validated allow-list only). */
  OPEN_EXTERNAL: 'desktop:open-external',
  /** Request the current app version (safe, non-sensitive). */
  GET_VERSION: 'desktop:get-version',
} as const;

export type IpcChannelValue = (typeof IpcChannel)[keyof typeof IpcChannel];

/** Allowed external URL schemes for the open-external channel. */
export const EXTERNAL_URL_SCHEMES = ['https:'] as const;
