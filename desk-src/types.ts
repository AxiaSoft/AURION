export type ViewId =
  | "command"
  | "markets"
  | "intelligence"
  | "calendar"
  | "strategies"
  | "prop"
  | "charts"
  | "terminal"
  | "backtest"
  | "history"
  | "upgrade"
  | "settings"
  | "themes"
  | "about";

export interface ConfirmRequest {
  title: string;
  body: string;
  okText?: string;
  cancelText?: string;
  danger?: boolean;
  resolve: (ok: boolean) => void;
}

export interface PricePromptRequest {
  title: string;
  label: string;
  initial: string;
  resolve: (price: number | null) => void;
}

export interface ToastItem {
  id: string;
  msg: string;
  at: number;
}

export interface NotifItem {
  id: string;
  kind: "signal" | "fill" | "pass" | "block" | "info";
  title: string;
  body?: string;
  extra?: string;
  symbol?: string;
  timeframe?: string;
  sig?: any;
  at: number;
  read?: boolean;
}

export interface TicketState {
  volume: string;
  type: "market" | "limit" | "stop";
  sl: string;
  tp: string;
  price: string;
}

declare global {
  const I18N: {
    lang: string;
    pack: Record<string, any>;
    load: (lang: string) => Promise<void>;
    apply: () => void;
    t: (key: string, vars?: Record<string, any>) => string;
    has: (key: string) => boolean;
    locale: () => string;
  };
  const API: {
    token: string;
    setToken: (t: string) => void;
    req: (method: string, path: string, body?: any) => Promise<any>;
    get: (path: string) => Promise<any>;
    post: (path: string, body?: any) => Promise<any>;
    download?: (path: string, filename?: string) => Promise<any>;
  };
  const LiveSocket: new (onMessage: (msg: any) => void) => {
    connect: () => void;
    close: () => void;
  };
  const Calendar: any;
  const CandleChart: any;

  interface Window {
    I18N?: typeof I18N;
    API?: typeof API;
    LiveSocket?: typeof LiveSocket;
    AurionTheme: any;
    AurionSkin: any;
    AurionColorPicker?: any;
    AurionWhen?: any;
    Calendar?: any;
    CandleChart?: any;
    AurionChartUI?: any;
    PNL?: any;
    AurionBtPdf?: any;
    AurionPropStages?: any;
    PROP_GUIDE?: {
      SECTIONS: Array<{
        id: string;
        title: Record<string, string>;
        lede?: Record<string, string>;
        rows: Array<{
          id: string;
          label: Record<string, string>;
          fa?: string;
          en?: string;
          ar?: string;
        }>;
      }>;
      pick: (obj: any, lang: string) => string;
    };
    AURION_onAuthLost?: () => void;
    cancelBacktest?: () => Promise<boolean>;
    __aurionWindowHidden?: boolean;
    chrome?: {
      webview?: {
        postMessage: (msg: string) => void;
        addEventListener: (type: string, fn: (e: any) => void) => void;
      };
    };
  }
}
