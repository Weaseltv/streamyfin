import { Platform } from "react-native";
import { WatchlistGrid } from "@/components/home/WatchlistGrid";

const TVFavorites = Platform.isTV
  ? (require("@/components/home/Favorites.tv").Favorites as React.ComponentType)
  : null;

/** The Watchlist tab: one grid with ALL / MOVIES / SHOWS and RANDOM, as on the TV. */
export default function FavoritesPage() {
  if (Platform.isTV && TVFavorites) {
    return <TVFavorites />;
  }
  return <WatchlistGrid />;
}
