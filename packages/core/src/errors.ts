export type ErrorCode =
  | 'VALIDATION_ERROR'
  | 'AUTH_REQUIRED'
  | 'INVALID_CREDENTIALS'
  | 'ACCOUNT_DISABLED'
  | 'FORBIDDEN'
  | 'NOT_FOUND'
  | 'TREE_NOT_FOUND'
  | 'TREE_BLOCKED'
  | 'TREE_EXISTS'
  | 'TREE_LOCKED'
  | 'TREE_SEALED'
  | 'OWNER_CANNOT_SEND'
  | 'NOT_TREE_OWNER'
  | 'MESSAGE_NOT_FOUND'
  | 'MESSAGE_NOT_OPENED'
  | 'MESSAGE_RATE_LIMITED'
  | 'CONTENT_REJECTED'
  | 'RATE_LIMITED'
  | 'USERNAME_TAKEN'
  | 'USER_NOT_FOUND'
  | 'INVALID_CURRENT_PASSWORD'
  | 'CANNOT_MODIFY_SELF'
  | 'CANNOT_RESET_SELF'
  | 'LAST_ADMIN'
  | 'REPORT_NOT_FOUND'
  | 'REPORT_NOT_PENDING'
  | 'INTERNAL_ERROR'
  | 'PAYLOAD_TOO_LARGE'
  | 'ORIGIN_MISMATCH'
  | 'ADMIN_NOT_CONFIGURED';

export interface ErrorBody {
  error: {
    code: ErrorCode;
    message: string;
    field?: string;
  };
}

/** Backwards-friendly alias used by the web client's error parser. */
export type ApiErrorBody = ErrorBody;

/**
 * A safe, intentional error that may be shown to the end user.
 * Anything that is not an AppError is treated as an internal error and never leaked.
 */
export class AppError extends Error {
  readonly code: ErrorCode;
  readonly httpStatus: number;
  readonly field: string | undefined;

  constructor(code: ErrorCode, httpStatus: number, message: string, field?: string) {
    super(message);
    this.name = 'AppError';
    this.code = code;
    this.httpStatus = httpStatus;
    this.field = field;
  }
}

export function validationError(message: string, field?: string): AppError {
  return new AppError('VALIDATION_ERROR', 400, message, field);
}

export function toErrorBody(error: AppError): ErrorBody {
  return {
    error: {
      code: error.code,
      message: error.message,
      ...(error.field ? { field: error.field } : {}),
    },
  };
}
