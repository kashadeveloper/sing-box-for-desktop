export interface ApiErrorExtra {
  code?: string;
  details?: unknown;
  [key: string]: unknown;
}

export interface ApiErrorResponse extends ApiErrorExtra {
  status: number;
  message: string;
}

export interface ApiVersionResponse {
  latest: number;
  supported: number[];
  app_version: string;
}
