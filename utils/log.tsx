import { atomWithStorage, createJSONStorage } from "jotai/utils";
import type React from "react";
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { AppState } from "react-native";
import { createBatchedLogStore } from "./batchedLogStore";
import { storage } from "./mmkv";

export type LogLevel = "INFO" | "WARN" | "ERROR" | "DEBUG";

export interface LogEntry {
  timestamp: string;
  level: LogLevel;
  message: string;
  data?: any;
}

const mmkvStorage = createJSONStorage(() => ({
  getItem: (key: string) => storage.getString(key) || null,
  setItem: (key: string, value: string) => storage.set(key, value),
  removeItem: (key: string) => storage.remove(key),
}));
const logsAtom = atomWithStorage("logs", [], mmkvStorage);

const LogContext = createContext<boolean>(false);

const logStore = createBatchedLogStore<LogEntry>({
  read: () => storage.getString("logs"),
  write: (value) => storage.set("logs", value),
});

export const writeToLog = (level: LogLevel, message: string, data?: any) => {
  const newEntry: LogEntry = {
    timestamp: new Date().toISOString(),
    level: level,
    message: message,
    data: data,
  };

  try {
    logStore.append(newEntry, level === "ERROR");
  } catch {
    // Some native/API errors carry circular data. Preserve the error message
    // and its urgency without allowing that payload to block the whole ring.
    logStore.append(
      { ...newEntry, data: "[Unserializable log data]" },
      level === "ERROR",
    );
  }
};

export const writeInfoLog = (message: string, data?: any) =>
  writeToLog("INFO", message, data);
export const writeErrorLog = (message: string, data?: any) =>
  writeToLog("ERROR", message, data);
export const writeDebugLog = (message: string, data?: any) => {
  if (process.env.EXPO_PUBLIC_WRITE_DEBUG === "1") {
    writeToLog("DEBUG", message, data);
  }
};

export const readFromLog = (): LogEntry[] => logStore.read();

export function useLog() {
  const inProvider = useContext(LogContext);
  if (!inProvider) {
    throw new Error("useLog must be used within a LogProvider");
  }

  // Initialize synchronously from the in-memory ring so the logs screen has
  // data on Frame 1 with zero root-provider state updates or query round-trip.
  const [logs, setLogs] = useState<LogEntry[]>(() => readFromLog());
  const versionRef = useRef<number>(logStore.version());

  useEffect(() => {
    const sync = () => {
      const nextVersion = logStore.version();
      if (nextVersion !== versionRef.current) {
        versionRef.current = nextVersion;
        setLogs(readFromLog());
      }
    };
    sync();
    const interval = setInterval(sync, 1000);
    return () => clearInterval(interval);
  }, []);

  const clearLogs = useCallback(() => {
    logStore.clear(true);
    versionRef.current = logStore.version();
    setLogs(readFromLog());
  }, []);

  return useMemo(() => ({ logs, clearLogs }), [logs, clearLogs]);
}

export function LogProvider({ children }: { children: React.ReactNode }) {
  useEffect(() => {
    const subscription = AppState.addEventListener("change", (state) => {
      if (state !== "active") logStore.flush();
    });
    return () => {
      subscription.remove();
      logStore.flush();
    };
  }, []);

  return <LogContext.Provider value={true}>{children}</LogContext.Provider>;
}

export default logsAtom;
