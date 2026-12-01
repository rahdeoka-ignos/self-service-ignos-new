export interface PinStatusResponse {
  hasPin: boolean;
  isDefaultPin: boolean;
  isLockedOut: boolean;
  lockoutRemainingSeconds: number;
  updatedAt?: string;
}

export interface VerifyPinResponse {
  success: boolean;
  message: string;
  token?: string;
  role?: "owner" | "staff";
  isDefaultPin?: boolean;
  isLockedOut?: boolean;
  remainingSeconds?: number;
  attemptsLeft?: number;
}

export interface ChangePinResponse {
  success: boolean;
  message: string;
}
