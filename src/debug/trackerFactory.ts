import * as vscode from 'vscode';
import { debugTracker, type DebugListener } from './tracker';

/** Escuta qualquer adaptador de debug. */
export function registerDebugTracker(listener: DebugListener): vscode.Disposable {
  return vscode.debug.registerDebugAdapterTrackerFactory('*', { createDebugAdapterTracker: (session) => debugTracker(session, listener) });
}
