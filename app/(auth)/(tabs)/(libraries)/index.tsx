import { Platform } from "react-native";
import { Libraries } from "@/components/library/Libraries";

const TVLibraries = Platform.isTV
  ? (require("@/components/library/TVLibraries")
      .TVLibraries as typeof import("@/components/library/TVLibraries").TVLibraries)
  : null;

export default function LibrariesPage() {
  if (Platform.isTV && TVLibraries) {
    return <TVLibraries />;
  }

  return <Libraries />;
}
