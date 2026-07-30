/**
 * Client-side loader + types for Tranzila's Hosted Fields SDK (TzlaHostedFields).
 * The SDK is a global loaded from a <script> tag; there is no npm package.
 *
 * Note: the secure field iframes (genfield.php) send
 * `Content-Security-Policy: frame-ancestors https:`, so they only render under
 * an HTTPS parent. Production is HTTPS; for local testing run Next dev over
 * HTTPS (`next dev --experimental-https`).
 */

const SDK_URL = "https://hf.tranzila.com/assets/js/thostedf.js";

export type HostedFieldConfig = {
  selector: string;
  placeholder?: string;
  tabindex?: number;
};

export type HostedFieldsCreateOptions = {
  sandbox?: boolean;
  styles?: Record<string, Record<string, string>>;
  fields: {
    credit_card_number: HostedFieldConfig;
    cvv?: HostedFieldConfig;
    expiry?: HostedFieldConfig;
    card_holder_id_number?: HostedFieldConfig;
  };
};

export type HostedFieldsChargeResponse = {
  transaction_response?: {
    success?: boolean;
    transaction_id?: string | number;
    credit_card_last_4_digits?: string;
    error?: string;
  };
} & Record<string, unknown>;

export type HostedFieldsChargeError = {
  error: string;
  error_description?: string;
  messages?: Array<{ field?: string; param?: string; message?: string; error?: string }>;
};

export type HostedFieldsInstance = {
  charge: (
    data: Record<string, string | number | boolean>,
    callback: (err: HostedFieldsChargeError | false, response: HostedFieldsChargeResponse) => void,
  ) => void;
  onEvent: (name: string, cb: (payload: { field?: string; isValid?: boolean }) => void) => void;
};

type TzlaHostedFieldsGlobal = { create: (o: HostedFieldsCreateOptions) => HostedFieldsInstance };

declare global {
  interface Window {
    TzlaHostedFields?: TzlaHostedFieldsGlobal;
  }
}

let loader: Promise<TzlaHostedFieldsGlobal> | null = null;

export function loadHostedFieldsSdk(): Promise<TzlaHostedFieldsGlobal> {
  if (typeof window === "undefined") {
    return Promise.reject(new Error("Hosted Fields SDK requires a browser."));
  }
  if (window.TzlaHostedFields) return Promise.resolve(window.TzlaHostedFields);
  if (loader) return loader;

  loader = new Promise((resolve, reject) => {
    const ready = () =>
      window.TzlaHostedFields
        ? resolve(window.TzlaHostedFields)
        : reject(new Error("TzlaHostedFields missing after load."));
    const existing = document.querySelector<HTMLScriptElement>(`script[src="${SDK_URL}"]`);
    if (existing) {
      existing.addEventListener("load", ready);
      existing.addEventListener("error", () => reject(new Error("Failed to load Hosted Fields SDK.")));
      if (window.TzlaHostedFields) ready();
      return;
    }
    const s = document.createElement("script");
    s.src = SDK_URL;
    s.async = true;
    s.addEventListener("load", ready);
    s.addEventListener("error", () => {
      loader = null;
      reject(new Error("Failed to load Hosted Fields SDK."));
    });
    document.head.appendChild(s);
  });
  return loader;
}
