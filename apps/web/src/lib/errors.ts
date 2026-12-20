import type { ErrorCode } from '@gift-tree/core';
import { ApiError, getErrorMessage } from './api';

/** Error codes that can reach the UI: server codes plus the client-side network sentinel. */
export type ApiErrorCode = ErrorCode | 'NETWORK_ERROR';

export type TreeErrorKind = 'not-found' | 'blocked' | 'unavailable';

export interface TreeErrorState {
  kind: TreeErrorKind;
  message: string;
}

export const TREE_ERROR_COPY: Record<TreeErrorKind, { eyebrow: string; title: string; body: string }> = {
  'not-found': {
    eyebrow: 'LOST IN THE PINES',
    title: '没有找到这棵圣诞树',
    body: '分享码可能写错了，或者树的主人已经把它收起来了。再核对一下链接，或者回首页看看别的风景。',
  },
  blocked: {
    eyebrow: 'A QUIET PAUSE',
    title: '这棵圣诞树暂时被屏蔽了',
    body: '它可能正在等待管理员复核。树上的祝福都还在，等复核结束后，再回来看看吧。',
  },
  unavailable: {
    eyebrow: 'A LITTLE SNOWSTORM',
    title: '树暂时没有加载出来',
    body: '可能是网络开小差了。稍等片刻再试一次，树还在这里等你。',
  },
};

/** Classifies an error thrown while loading a tree. Never exposes server internals. */
export function classifyTreeError(error: unknown): TreeErrorState {
  if (error instanceof ApiError) {
    if (error.code === 'TREE_NOT_FOUND') {
      return { kind: 'not-found', message: error.message };
    }
    if (error.code === 'TREE_BLOCKED') {
      return { kind: 'blocked', message: error.message };
    }
    return { kind: 'unavailable', message: getErrorMessage(error, TREE_ERROR_COPY.unavailable.body) };
  }
  return { kind: 'unavailable', message: TREE_ERROR_COPY.unavailable.body };
}

/** Error codes that mean the tree's own state changed and the page should refetch. */
export const TREE_STATE_ERROR_CODES = new Set<string>([
  'TREE_BLOCKED',
  'TREE_NOT_FOUND',
  'TREE_LOCKED',
  'TREE_SEALED',
  'OWNER_CANNOT_SEND',
  'NOT_TREE_OWNER',
  'MESSAGE_NOT_FOUND',
  'MESSAGE_NOT_OPENED',
]);

export function isAuthError(error: unknown): boolean {
  return error instanceof ApiError && error.code === 'AUTH_REQUIRED';
}
