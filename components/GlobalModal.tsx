import { BottomSheetModal } from "@gorhom/bottom-sheet";
import {
  type ReactNode,
  useCallback,
  useEffect,
  useMemo,
  useState,
} from "react";
import { useWindowDimensions } from "react-native";
import {
  NeonMenuSheetContext,
  useMenuSheetMetrics,
} from "@/components/common/NeonMenuSheet";
import {
  NeonSheetBackdrop,
  neonMenuSheetModalProps,
  neonSheetBackgroundStyle,
  neonSheetHandleIndicatorStyle,
  neonSheetHandleStyle,
} from "@/components/common/NeonSheet";
import { SHEET_MAX_HEIGHT_RATIO } from "@/constants/Values";
import { useGlobalModal } from "@/providers/GlobalModalProvider";

/**
 * GlobalModal Component
 *
 * This component renders a global bottom sheet modal that can be controlled
 * from anywhere in the app using the useGlobalModal hook.
 *
 * Place this component at the root level of your app (in _layout.tsx)
 * after BottomSheetModalProvider.
 */
export const GlobalModal = () => {
  const { modalState, isVisible } = useGlobalModal();
  const [hasEverOpened, setHasEverOpened] = useState(
    () => isVisible && Boolean(modalState.content),
  );

  if (isVisible && modalState.content && !hasEverOpened) {
    setHasEverOpened(true);
  }

  // Lazy-mount <BottomSheetModal> only after the first showModal() call so
  // cold boot avoids mounting an unused sheet host (matches IntroSheetProvider).
  if (!hasEverOpened && !(isVisible && modalState.content)) {
    return null;
  }

  return <GlobalModalInner />;
};

const GlobalModalInner = () => {
  const { hideModal, modalState, modalRef, isVisible } = useGlobalModal();
  // Derived here rather than passed in by callers: this component re-renders on
  // rotation, so a sheet that is already open follows the new window height.
  const { height: windowHeight } = useWindowDimensions();
  const maxDynamicContentSize = windowHeight * SHEET_MAX_HEIGHT_RATIO;
  const { topInset, openHeight } = useMenuSheetMetrics();

  // The options of the sheet last shown. `hideModal` clears the state as the
  // sheet starts to slide away; holding on to them keeps a menu's heights
  // and scrim until it is gone.
  const [shown, setShown] = useState(modalState);
  if (modalState.content && modalState !== shown) setShown(modalState);
  const menu = !!shown.options?.menu;

  // A menu whose options run past its opening height gets the full-height
  // stop (`NeonMenuSheetContext.expand`), for that menu only.
  const [expandedFor, setExpandedFor] = useState<ReactNode>(null);
  const extendable =
    menu && expandedFor !== null && expandedFor === shown.content;
  const menuContext = useMemo(
    () => ({ expand: () => setExpandedFor(shown.content) }),
    [shown.content],
  );
  const menuSnapPoints = useMemo(
    () => (extendable ? [openHeight, "100%"] : [openHeight]),
    [extendable, openHeight],
  );

  useEffect(() => {
    if (isVisible && modalState.content) {
      modalRef.current?.present();
    }
  }, [isVisible, modalState.content, modalRef]);

  const handleSheetChanges = useCallback(
    (index: number) => {
      if (index === -1) {
        hideModal();
      }
    },
    [hideModal],
  );

  // The P14 panel: `card` fill with a 1pt `line2` top border, radius 0, no
  // grabber (the sheet head carries the close glyph), flat `stage` scrim.
  const defaultOptions = {
    enableDynamicSizing: true,
    enablePanDownToClose: true,
    backgroundStyle: neonSheetBackgroundStyle,
    handleIndicatorStyle: neonSheetHandleIndicatorStyle,
  };

  // Merge default options with provided options
  const modalOptions = { ...defaultOptions, ...shown.options };

  const sizing = menu
    ? // WeaselTV's menu: a fixed opening height, the full-height stop when
      // the options need it, and room for the status bar above it.
      {
        snapPoints: menuSnapPoints,
        enableDynamicSizing: false,
        topInset,
      }
    : modalOptions.snapPoints
      ? // Dynamic sizing is on by default and would add a content-height
        // detent next to the requested snap points, so turn it off for
        // callers that ask for fixed heights.
        { snapPoints: modalOptions.snapPoints, enableDynamicSizing: false }
      : {
          enableDynamicSizing: modalOptions.enableDynamicSizing,
          maxDynamicContentSize,
        };

  return (
    <BottomSheetModal
      ref={modalRef}
      {...sizing}
      onChange={handleSheetChanges}
      backdropComponent={
        menu ? neonMenuSheetModalProps.backdropComponent : NeonSheetBackdrop
      }
      handleIndicatorStyle={modalOptions.handleIndicatorStyle}
      handleStyle={neonSheetHandleStyle}
      backgroundStyle={
        menu
          ? neonMenuSheetModalProps.backgroundStyle
          : modalOptions.backgroundStyle
      }
      enablePanDownToClose={modalOptions.enablePanDownToClose}
      enableDismissOnClose
      // Left at gorhom's defaults on purpose. `adjustResize` only means
      // something when the window actually resizes for the keyboard, and this
      // app draws edge to edge, so it never does — setting it drove the sheet
      // down behind the keyboard instead. Sheets with inputs scroll their own
      // content out of the way (see CustomHeaderSheet).
      keyboardBlurBehavior='restore'
      stackBehavior='push'
      style={{ zIndex: 1000 }}
    >
      {menu ? (
        <NeonMenuSheetContext.Provider value={menuContext}>
          {modalState.content}
        </NeonMenuSheetContext.Provider>
      ) : (
        modalState.content
      )}
    </BottomSheetModal>
  );
};
