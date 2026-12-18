import type React from "react";
import {
  createContext,
  type ReactNode,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { IntroSheet, type IntroSheetRef } from "@/components/IntroSheet";

interface IntroSheetContextType {
  showIntro: () => void;
  hideIntro: () => void;
}

const IntroSheetContext = createContext<IntroSheetContextType | undefined>(
  undefined,
);

export const useIntroSheet = () => {
  const context = useContext(IntroSheetContext);
  if (!context) {
    throw new Error("useIntroSheet must be used within IntroSheetProvider");
  }
  return context;
};

interface IntroSheetProviderProps {
  children: ReactNode;
}

export const IntroSheetProvider: React.FC<IntroSheetProviderProps> = ({
  children,
}) => {
  const sheetRef = useRef<IntroSheetRef>(null);
  const [mounted, setMounted] = useState(false);
  const pendingPresentRef = useRef(false);

  const showIntro = useCallback(() => {
    if (sheetRef.current) {
      sheetRef.current.present();
      return;
    }
    pendingPresentRef.current = true;
    setMounted(true);
  }, []);

  const hideIntro = useCallback(() => {
    pendingPresentRef.current = false;
    sheetRef.current?.dismiss();
  }, []);

  useEffect(() => {
    if (mounted && pendingPresentRef.current && sheetRef.current) {
      pendingPresentRef.current = false;
      sheetRef.current.present();
    }
  }, [mounted]);

  const value = useMemo(
    () => ({
      showIntro,
      hideIntro,
    }),
    [showIntro, hideIntro],
  );

  return (
    <IntroSheetContext.Provider value={value}>
      {children}
      {mounted ? <IntroSheet ref={sheetRef} /> : null}
    </IntroSheetContext.Provider>
  );
};
