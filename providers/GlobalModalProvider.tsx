import type { BottomSheetModal } from "@gorhom/bottom-sheet";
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

import { BackHandler, Platform } from "react-native";

interface ModalOptions {
  /**
   * A selection menu (`NeonListMenu`, `NeonMenuSheet`): WeaselTV's menu sheet,
   * opening at 72 % of the screen and growing to full height when its options
   * run longer. Overrides the sizing options below.
   */
  menu?: boolean;
  enableDynamicSizing?: boolean;
  snapPoints?: (string | number)[];
  enablePanDownToClose?: boolean;
  backgroundStyle?: object;
  handleIndicatorStyle?: object;
}

interface GlobalModalState {
  content: ReactNode | null;
  options?: ModalOptions;
}

interface GlobalModalActions {
  showModal: (content: ReactNode, options?: ModalOptions) => void;
  hideModal: () => void;
}

interface GlobalModalContextType extends GlobalModalActions {
  isVisible: boolean;
  modalState: GlobalModalState;
  modalRef: React.RefObject<BottomSheetModal | null>;
}

const GlobalModalActionsContext = createContext<GlobalModalActions | undefined>(
  undefined,
);

const GlobalModalContext = createContext<GlobalModalContextType | undefined>(
  undefined,
);

/** Stable modal actions that never re-render when a sheet opens or closes. */
export const useGlobalModalActions = (): GlobalModalActions => {
  const context = useContext(GlobalModalActionsContext);
  if (!context) {
    throw new Error(
      "useGlobalModalActions must be used within GlobalModalProvider",
    );
  }
  return context;
};

export const useGlobalModal = () => {
  const context = useContext(GlobalModalContext);
  if (!context) {
    throw new Error("useGlobalModal must be used within GlobalModalProvider");
  }
  return context;
};

interface GlobalModalProviderProps {
  children: ReactNode;
}

export const GlobalModalProvider: React.FC<GlobalModalProviderProps> = ({
  children,
}) => {
  const [modalState, setModalState] = useState<GlobalModalState>({
    content: null,
    options: undefined,
  });
  const [isVisible, setIsVisible] = useState(false);
  const modalRef = useRef<BottomSheetModal>(null);

  const showModal = useCallback(
    (content: ReactNode, options?: ModalOptions) => {
      setModalState({ content, options });
      setIsVisible(true);
    },
    [],
  );

  const hideModal = useCallback(() => {
    modalRef.current?.dismiss();
    setIsVisible(false);
    // Clear content after dismiss animation completes
    requestAnimationFrame(() => {
      setModalState({ content: null, options: undefined });
    });
  }, []);

  useEffect(() => {
    if (Platform.OS !== "android") return;

    const onBackPress = () => {
      if (isVisible) {
        hideModal();
        return true;
      }
      return false;
    };

    const subscription = BackHandler.addEventListener(
      "hardwareBackPress",
      onBackPress,
    );

    return () => subscription.remove();
  }, [isVisible, hideModal]);

  const actions = useMemo<GlobalModalActions>(
    () => ({ showModal, hideModal }),
    [showModal, hideModal],
  );

  const value = useMemo<GlobalModalContextType>(
    () => ({
      showModal,
      hideModal,
      isVisible,
      modalState,
      modalRef,
    }),
    [showModal, hideModal, isVisible, modalState],
  );

  return (
    <GlobalModalActionsContext.Provider value={actions}>
      <GlobalModalContext.Provider value={value}>
        {children}
      </GlobalModalContext.Provider>
    </GlobalModalActionsContext.Provider>
  );
};

export type { GlobalModalActions, GlobalModalContextType, ModalOptions };
