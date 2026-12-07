import type {
  CatalogueSearchPayload,
  CatalogueSearchResult,
  DownloadSource,
} from "@types";

import {
  useAppDispatch,
  useAppSelector,
  useFormat,
  usePopularSteamTags,
} from "@renderer/hooks";
import {
  lazy,
  Suspense,
  useCallback,
  useDeferredValue,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type RefObject,
} from "react";

import "./catalogue.scss";

import { Button } from "@renderer/components/button/button";
import {
  StoreGameCard,
  StoreGameCardSkeleton,
} from "@renderer/components/store-game-card/store-game-card";
import { StoreGameRow } from "@renderer/components/store-game-row/store-game-row";
import { SegmentedControl } from "@renderer/components/segmented-control/segmented-control";
import { SelectField } from "@renderer/components/select-field/select-field";
import { setFilters, setMode } from "@renderer/features";
import { useCatalogue } from "@renderer/hooks/use-catalogue";
import { useLaunchboxFilters } from "@renderer/hooks/use-launchbox-filters";
import { logger } from "@renderer/logger";
import { debounce } from "lodash-es";
import { useTranslation } from "react-i18next";
import Skeleton, { SkeletonTheme } from "react-loading-skeleton";
import cn from "classnames";
import { getClassicsPlatformGroup } from "./classics-platform-group";
import {
  chooseBrowseBackend,
  NON_GAME_STEAM_GENRES,
  isHydraRateLimitError,
  orderFacetItems,
  passesBrowseExtras,
  toHydraSearchPayload,
  toSteamSearchQuery,
  type BrowseBackend,
  type BrowsePlayer,
} from "@shared";
import { CheckboxField } from "@renderer/components/checkbox-field/checkbox-field";
import { SidebarSection } from "@renderer/components/sidebar-section/sidebar-section";
import { TagPicker } from "@renderer/components/tag-picker/tag-picker";
import { useTuneSettings } from "./use-tune-settings";
import { useSteamTagLabels } from "./use-steam-tag-labels";
import { SavedSearches } from "./saved-searches";
import { FilterItem, type FilterCategory } from "./filter-item";
import { FacetSearchSection } from "./facet-search-section";
import { useFacetCounts } from "./use-facet-counts";
import { useMediaQuery } from "@renderer/hooks/use-media-query";
import { FilterSection, type FilterSectionItem } from "./filter-section";
import { GameItemClassics } from "./game-item-classics";
import {
  DeviceDesktopIcon,
  FilterIcon,
  ListUnorderedIcon,
  TableIcon,
} from "@primer/octicons-react";
import { ClassicsIcon } from "@renderer/pages/library/category-filter";
import {
  appendCatalogueResults,
  CATALOGUE_PAGE_SIZE,
  catalogueResultsCache,
  getCatalogueQueryKey,
} from "./catalogue-results-cache";
import { useCatalogueView } from "./use-catalogue-view";
import { useCatalogueRowDetails } from "./use-catalogue-row-details";
import {
  catalogueKey,
  isOwnedLibraryState,
  type CatalogueLibraryState,
} from "./catalogue-library-state";
import {
  ClassicsOnboardingModal,
  hasDismissedClassicsOnboarding,
} from "@renderer/components/classics-onboarding-modal/classics-onboarding-modal";

const ProtonCompatibilitySection = lazy(async () => {
  const mod = await import("./proton-compatibility-section");
  return { default: mod.ProtonCompatibilitySection };
});

const ReleaseYearSection = lazy(async () => {
  const mod = await import("./release-year-section");
  return { default: mod.ReleaseYearSection };
});

const MIN_RELEASE_YEAR = 1970;

type CompatibilityThreshold<Value extends string> = {
  value: string;
  labelKey: string;
  values: Value[];
  tier?: "silver" | "gold" | "platinum";
};

const classicsPlatformGroups = [
  { label: "Sony", value: "sony" },
  { label: "Nintendo", value: "nintendo" },
  { label: "Other", value: "other" },
] as const;

const PAGE_SIZE = CATALOGUE_PAGE_SIZE;

/** Why a search failed: Hydra's rate limit reads differently from the rest. */
type SearchFailure = "failed" | "rate-limited";
/** Below this width the filters move into a drawer. */
const NARROW_QUERY = "(max-width: 1100px)";

const clearAllCategoryFilters = {
  genres: [],
  tags: [],
  downloadSourceFingerprints: [],
  developers: [],
  publishers: [],
  protondbSupportBadges: [],
  deckCompatibility: [],
  releaseYear: undefined,
  platforms: [],
  excludeTags: [],
  players: [],
  useAvoidList: false,
};

const BROWSE_PLAYERS: BrowsePlayer[] = ["single", "coop", "pvp", "local"];

const sortValues = [
  "popularity:desc",
  "releaseDate:desc",
  "releaseDate:asc",
  "alphabetical:asc",
  "alphabetical:desc",
  "hydraScore:desc",
  "reviewScore:desc",
  "bestRated:desc",
] as const;

type CatalogueSortValue = (typeof sortValues)[number];

const protonCompatibilityThresholds: CompatibilityThreshold<
  CatalogueSearchPayload["protondbSupportBadges"][number]
>[] = [
  {
    value: "silver_plus",
    labelKey: "protondb_silver_plus",
    values: ["silver", "gold", "platinum"],
    tier: "silver",
  },
  {
    value: "gold_plus",
    labelKey: "protondb_gold_plus",
    values: ["gold", "platinum"],
    tier: "gold",
  },
  {
    value: "platinum_only",
    labelKey: "protondb_platinum_only",
    values: ["platinum"],
    tier: "platinum",
  },
];

const areSameValues = (first: string[], second: string[]) =>
  first.length === second.length &&
  first.every((item) => second.includes(item));

interface CatalogueBrowseProps {
  /** The page's scroll container, owned by the tabs around this. */
  scrollRef: RefObject<HTMLDivElement>;
  hideOwned: boolean;
  libraryStates: Map<string, CatalogueLibraryState>;
}

/** The whole catalogue with its filters. */
export function CatalogueBrowse({
  scrollRef: cataloguePageRef,
  hideOwned,
  libraryStates,
}: Readonly<CatalogueBrowseProps>) {
  const requestSequenceRef = useRef(0);
  const hasResultsRef = useRef(false);

  const { steamDevelopers, steamPublishers, downloadSources } = useCatalogue();

  const { steamGenres, steamUserTags, filters, mode } = useAppSelector(
    (state) => state.catalogueSearch
  );
  const launchboxFilters = useLaunchboxFilters(mode === "classics");
  const deferredTitleFilter = useDeferredValue(filters.title);

  const effectiveFilters = useMemo(() => {
    return {
      ...filters,
      title: deferredTitleFilter,
    };
  }, [filters, deferredTitleFilter]);

  const [isLoading, setIsLoading] = useState(true);

  const [results, setResults] = useState<CatalogueSearchResult[]>([]);
  const [searchError, setSearchError] = useState<SearchFailure | null>(null);
  const searchFailed = searchError !== null;
  const [resultsMode, setResultsMode] = useState(mode);

  const [itemsCount, setItemsCount] = useState(0);
  const [pagesLoaded, setPagesLoaded] = useState(1);
  const [isLoadingMore, setIsLoadingMore] = useState(false);
  const pendingScrollRef = useRef<number | null>(null);

  const [view, handleViewChange] = useCatalogueView();

  const tune = useTuneSettings();
  const tagLabels = useSteamTagLabels();
  const avoidTags = tune.options.avoidTags;
  const avoidTagsRef = useRef(avoidTags);
  avoidTagsRef.current = avoidTags;
  const [backend, setBackend] = useState<BrowseBackend>("hydra");

  // The search API can't exclude games, so owned ones drop out of the page.
  const visibleResults = useMemo(
    () =>
      hideOwned
        ? results.filter(
            (game) =>
              !isOwnedLibraryState(libraryStates.get(catalogueKey(game)))
          )
        : results,
    [results, hideOwned, libraryStates]
  );

  const [showClassicsOnboarding, setShowClassicsOnboarding] = useState(false);
  const classicsOnboardingTriggeredRef = useRef(false);

  useEffect(() => {
    if (
      mode === "classics" &&
      !classicsOnboardingTriggeredRef.current &&
      !hasDismissedClassicsOnboarding()
    ) {
      classicsOnboardingTriggeredRef.current = true;
      setShowClassicsOnboarding(true);
    }
  }, [mode]);

  const { formatNumber } = useFormat();

  const dispatch = useAppDispatch();

  const { t, i18n } = useTranslation("catalogue");
  const shouldShowProtonFeatures = window.electron.platform === "linux";
  const isNarrow = useMediaQuery(NARROW_QUERY);
  const [isDrawerOpen, setIsDrawerOpen] = useState(false);

  // The drawer closes when the window is wide enough to show the filters.
  useEffect(() => {
    if (!isNarrow) setIsDrawerOpen(false);
  }, [isNarrow]);

  useEffect(() => {
    if (!isDrawerOpen) return;
    const close = (event: KeyboardEvent) => {
      if (event.key === "Escape") setIsDrawerOpen(false);
    };
    window.addEventListener("keydown", close);
    return () => window.removeEventListener("keydown", close);
  }, [isDrawerOpen]);

  const queryKey = useMemo(
    () =>
      getCatalogueQueryKey(
        effectiveFilters,
        mode,
        downloadSources.map((source) => source.id)
      ) +
      (effectiveFilters.useAvoidList ? `|avoid:${avoidTags.join(",")}` : ""),
    [effectiveFilters, mode, downloadSources, avoidTags]
  );
  // The search the shown results belong to; lags queryKey while one loads.
  const resultsKeyRef = useRef<string | null>(null);

  const fetchPage = useCallback(
    async (
      filters: CatalogueSearchPayload,
      downloadSources: DownloadSource[],
      offset: number,
      mode: "modern" | "classics"
    ): Promise<
      | {
          edges: CatalogueSearchResult[];
          count: number;
          backend: BrowseBackend;
        }
      | { failure: SearchFailure }
    > => {
      const avoid = avoidTagsRef.current;
      const backend =
        mode === "classics" ? "hydra" : chooseBrowseBackend(filters, avoid);

      if (backend === "steam") {
        const page = await window.electron
          .searchSteamStoreGames({
            ...toSteamSearchQuery(filters, avoid),
            start: offset,
            count: PAGE_SIZE,
          })
          .catch((error: unknown) => {
            logger.error("Steam store search failed", error);
            return null;
          });
        return page ? { ...page, backend } : { failure: "failed" };
      }

      const { platforms, ...restFilters } = toHydraSearchPayload(filters);
      const baseRequest = {
        ...restFilters,
        take: PAGE_SIZE,
        skip: offset,
        downloadSourceIds: downloadSources.map(
          (downloadSource) => downloadSource.id
        ),
      };

      const requestData =
        mode === "classics"
          ? {
              ...baseRequest,
              shops: ["launchbox"],
              platforms: platforms ?? [],
            }
          : baseRequest;

      const response = await window.electron.hydraApi
        .post<{
          edges: CatalogueSearchResult[];
          count: number;
        }>("/catalogue/search", {
          data: requestData,
          needsAuth: false,
        })
        .catch((error: unknown) => {
          logger.error("Catalogue search failed", error);
          return {
            failure: isHydraRateLimitError(error)
              ? ("rate-limited" as const)
              : ("failed" as const),
          };
        });
      if ("failure" in response) return response;
      if (backend === "hydra") return { ...response, backend };

      // Hydra's search can't leave tags out or ask for players: drop what
      // doesn't pass from each page, so the count is only approximate.
      const facts = await window.electron
        .getStoreFilterFacts(
          response.edges
            .filter((game) => game.shop === "steam")
            .map((game) => game.objectId)
        )
        .catch(
          () => ({}) as Record<string, { tags: number[]; players: number[] }>
        );
      return {
        count: response.count,
        backend,
        edges: response.edges.filter(
          (game) =>
            game.shop !== "steam" ||
            passesBrowseExtras(facts[game.objectId], filters, avoid)
        ),
      };
    },
    []
  );

  const debouncedSearch = useRef(
    debounce(
      async (
        filters: CatalogueSearchPayload,
        downloadSources: DownloadSource[],
        requestId: number,
        mode: "modern" | "classics",
        key: string
      ) => {
        const page = await fetchPage(filters, downloadSources, 0, mode);

        if (requestId !== requestSequenceRef.current) return;

        const response = "failure" in page ? null : page;
        resultsKeyRef.current = key;
        setResults(response?.edges ?? []);
        setBackend(response?.backend ?? "hydra");
        setResultsMode(mode);
        setItemsCount(response?.count ?? 0);
        setPagesLoaded(1);
        setSearchError("failure" in page ? page.failure : null);
        setIsLoading(false);
      },
      500
    )
  ).current;

  const loadMore = async () => {
    const requestId = requestSequenceRef.current;
    setIsLoadingMore(true);
    const response = await fetchPage(
      effectiveFilters,
      downloadSources,
      pagesLoaded * PAGE_SIZE,
      mode
    );
    if (requestId === requestSequenceRef.current && !("failure" in response)) {
      setResults((current) => appendCatalogueResults(current, response.edges));
      setItemsCount(response.count);
      setPagesLoaded((current) => current + 1);
    }
    setIsLoadingMore(false);
  };

  const decodeHTML = (s: string) =>
    s.replaceAll("&amp;", "&").replaceAll("&lt;", "<").replaceAll("&gt;", ">");

  useEffect(() => {
    hasResultsRef.current = results.length > 0;
  }, [results.length]);

  const isModeTransitioning = resultsMode !== mode;
  const showSkeleton = isLoading || isModeTransitioning;

  useEffect(() => {
    const requestId = ++requestSequenceRef.current;

    // Coming back to the same search: show what was loaded, where you were.
    const cached = catalogueResultsCache.get<CatalogueSearchResult>(queryKey);
    if (cached) {
      resultsKeyRef.current = queryKey;
      setResults(cached.results);
      setResultsMode(mode);
      setItemsCount(cached.itemsCount);
      setPagesLoaded(cached.pagesLoaded);
      setSearchError(null);
      setIsLoading(false);
      pendingScrollRef.current = cached.scrollTop;
      return;
    }

    if (!hasResultsRef.current) {
      setIsLoading(true);
    }
    cataloguePageRef.current?.scrollTo({ top: 0, behavior: "instant" });

    debouncedSearch(
      effectiveFilters,
      downloadSources,
      requestId,
      mode,
      queryKey
    );

    return () => {
      debouncedSearch.cancel();
    };
    // The search is identified by queryKey.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [queryKey, debouncedSearch]);

  useEffect(() => {
    if (isLoading || searchFailed || !resultsKeyRef.current) return;
    catalogueResultsCache.set({
      key: resultsKeyRef.current,
      results,
      itemsCount,
      pagesLoaded,
      scrollTop: cataloguePageRef.current?.scrollTop ?? 0,
    });
  }, [
    results,
    itemsCount,
    pagesLoaded,
    isLoading,
    searchFailed,
    cataloguePageRef,
  ]);

  useLayoutEffect(() => {
    if (pendingScrollRef.current === null || isLoading) return;
    cataloguePageRef.current?.scrollTo({
      top: pendingScrollRef.current,
      behavior: "instant",
    });
    pendingScrollRef.current = null;
  }, [results, isLoading, cataloguePageRef]);

  useEffect(() => {
    const page = cataloguePageRef.current;
    if (!page) return;

    const handleScroll = () => {
      if (resultsKeyRef.current) {
        catalogueResultsCache.setScrollTop(
          resultsKeyRef.current,
          page.scrollTop
        );
      }
    };

    page.addEventListener("scroll", handleScroll, { passive: true });
    return () => page.removeEventListener("scroll", handleScroll);
  }, [cataloguePageRef]);

  const language = i18n.language.split("-")[0];

  const steamGenresMapping = useMemo<Record<string, string>>(() => {
    if (!steamGenres[language]) return {};

    return steamGenres[language].reduce((prev, genre, index) => {
      prev[genre] = steamGenres["en"][index];
      return prev;
    }, {});
  }, [steamGenres, language]);

  const { counts: facetCounts, library: libraryFacets } = useFacetCounts();

  // Selected first, then what your library suggests, then by how many games
  // have it. Software categories are not games and stay out of Genres.
  const steamGenresFilterItems = useMemo<FilterSectionItem[]>(() => {
    const counts = facetCounts
      ? new Map<string | number, number>(Object.entries(facetCounts.genres))
      : null;

    return orderFacetItems(
      Object.entries(steamGenresMapping)
        .filter(([, value]) => !NON_GAME_STEAM_GENRES.has(value))
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([label, value]) => ({ label, value })),
      counts,
      new Set(filters.genres)
    ).map((item) => ({
      ...item,
      checked: filters.genres.includes(String(item.value)),
      facetGroup: item.group,
    }));
  }, [steamGenresMapping, filters.genres, facetCounts]);

  const popularTags = usePopularSteamTags();

  const steamUserTagsFilterItems = useMemo<FilterSectionItem[]>(() => {
    if (!steamUserTags[language]) return [];

    const counts = facetCounts
      ? new Map<string | number, number>(
          Object.entries(facetCounts.tags).map(([id, count]) => [
            Number(id),
            count,
          ])
        )
      : null;
    // Before the counts are in, Steam's own popularity order stands in.
    const rank = new Map(popularTags.tags.map((tag, index) => [tag.id, index]));

    const ordered = orderFacetItems(
      Object.entries(steamUserTags[language])
        .map(([label, value]) => ({ label, value }))
        .sort(
          (a, b) =>
            (rank.get(a.value) ?? Infinity) - (rank.get(b.value) ?? Infinity) ||
            a.label.localeCompare(b.label)
        ),
      counts,
      new Set(filters.tags),
      libraryFacets?.tagIds ?? []
    );

    return ordered.map((item) => ({
      ...item,
      checked: filters.tags.includes(Number(item.value)),
      facetGroup: item.group,
    }));
  }, [
    steamUserTags,
    filters.tags,
    language,
    popularTags,
    facetCounts,
    libraryFacets,
  ]);

  const classicsPlatforms = useMemo(
    () => filters.platforms ?? [],
    [filters.platforms]
  );

  const classicsFilterSections = useMemo(() => {
    return [
      {
        title: t("platforms"),
        key: "platforms" as const,
        items: launchboxFilters.platforms.map((platform) => ({
          label: platform.name,
          value: platform.key,
          checked: classicsPlatforms.includes(platform.key),
          group: getClassicsPlatformGroup(platform.name),
        })),
      },
      {
        title: t("genres"),
        key: "genres" as const,
        items: launchboxFilters.genres.map((genre) => ({
          label: genre,
          value: genre,
          checked: filters.genres.includes(genre),
        })),
      },
      {
        title: t("download_sources"),
        key: "downloadSourceFingerprints" as const,
        items: downloadSources
          .filter((source) => source.fingerprint)
          .map((source) => ({
            label: source.name,
            value: source.fingerprint!,
            checked: filters.downloadSourceFingerprints.includes(
              source.fingerprint!
            ),
          })),
      },
    ];
  }, [
    launchboxFilters,
    filters.genres,
    filters.downloadSourceFingerprints,
    downloadSources,
    classicsPlatforms,
    t,
  ]);

  const classicsGroupedFilters = useMemo(() => {
    return [
      ...classicsPlatforms.map((platform) => ({
        label:
          launchboxFilters.platforms.find((p) => p.key === platform)?.name ??
          platform,
        filterType: t("platforms"),
        category: "platforms" as FilterCategory,
        key: "platforms",
        value: platform,
      })),
      ...filters.genres.map((genre) => ({
        label: genre,
        filterType: t("genres"),
        category: "genres" as FilterCategory,
        key: "genres",
        value: genre,
      })),
      ...filters.developers.map((developer) => ({
        label: developer,
        filterType: t("developers"),
        category: "developers" as FilterCategory,
        key: "developers",
        value: developer,
      })),
      ...filters.publishers.map((publisher) => ({
        label: decodeHTML(publisher),
        filterType: t("publishers"),
        category: "publishers" as FilterCategory,
        key: "publishers",
        value: publisher,
      })),
      ...filters.downloadSourceFingerprints.map((fingerprint) => ({
        label: downloadSources.find(
          (source) => source.fingerprint === fingerprint
        )?.name as string,
        filterType: t("download_sources"),
        category: "downloadSourceFingerprints" as FilterCategory,
        key: "downloadSourceFingerprints",
        value: fingerprint,
      })),
    ];
  }, [
    classicsPlatforms,
    filters.genres,
    filters.developers,
    filters.publishers,
    filters.downloadSourceFingerprints,
    downloadSources,
    launchboxFilters.platforms,
    t,
  ]);

  const groupedFilters = useMemo(() => {
    const protonThreshold = protonCompatibilityThresholds.find((threshold) =>
      areSameValues(threshold.values, filters.protondbSupportBadges)
    );
    const deckCompatible = areSameValues(filters.deckCompatibility, [
      "playable",
      "verified",
    ]);

    return [
      ...filters.genres.map((genre) => ({
        label: Object.keys(steamGenresMapping).find(
          (key) => steamGenresMapping[key] === genre
        ) as string,
        filterType: t("genres"),
        category: "genres" as FilterCategory,
        key: "genres",
        value: genre,
      })),

      ...filters.tags.map((tag) => {
        const tagsForLanguage = steamUserTags[language] ?? {};
        return {
          label: Object.keys(tagsForLanguage).find(
            (key) => tagsForLanguage[key] === tag
          ),
          filterType: t("tags"),
          category: "tags" as FilterCategory,
          key: "tags",
          value: tag,
        };
      }),

      ...(filters.excludeTags ?? []).map((tag) => ({
        label: tagLabels.get(tag) ?? String(tag),
        filterType: t("exclude_tags"),
        category: "excludeTags" as FilterCategory,
        key: "excludeTags",
        value: tag,
      })),

      ...(filters.useAvoidList && avoidTags.length > 0
        ? [
            {
              label: t("use_avoid_list_chip", { count: avoidTags.length }),
              filterType: t("exclude_tags"),
              category: "excludeTags" as FilterCategory,
              key: "useAvoidList",
              value: "toggle",
            },
          ]
        : []),

      ...(filters.players ?? []).map((player) => ({
        label: t(`players_${player}`),
        filterType: t("players"),
        category: "players" as FilterCategory,
        key: "players",
        value: player,
      })),

      ...filters.downloadSourceFingerprints.map((fingerprint) => ({
        label: downloadSources.find(
          (source) => source.fingerprint === fingerprint
        )?.name as string,
        filterType: t("download_sources"),
        category: "downloadSourceFingerprints" as FilterCategory,
        key: "downloadSourceFingerprints",
        value: fingerprint,
      })),

      ...filters.developers.map((developer) => ({
        label: developer,
        filterType: t("developers"),
        category: "developers" as FilterCategory,
        key: "developers",
        value: developer,
      })),

      ...filters.publishers.map((publisher) => ({
        label: decodeHTML(publisher),
        filterType: t("publishers"),
        category: "publishers" as FilterCategory,
        key: "publishers",
        value: publisher,
      })),

      ...(shouldShowProtonFeatures &&
      protonThreshold &&
      protonThreshold.values.length
        ? [
            {
              label: t(protonThreshold.labelKey),
              filterType: t("protondb"),
              category: "protondbSupportBadges" as FilterCategory,
              key: "protondbSupportBadges",
              value: "threshold",
            },
          ]
        : []),

      ...(shouldShowProtonFeatures && deckCompatible
        ? [
            {
              label: t("steam_deck_compatible"),
              filterType: t("steam_deck_minimum"),
              category: "deckCompatibility" as FilterCategory,
              key: "deckCompatibility",
              value: "threshold",
            },
          ]
        : []),

      ...(filters.releaseYear
        ? [
            {
              label: `${filters.releaseYear.gte ?? MIN_RELEASE_YEAR} – ${filters.releaseYear.lte ?? new Date().getFullYear()}`,
              filterType: t("release_year"),
              category: "releaseYear" as FilterCategory,
              key: "releaseYear",
              value: "range",
            },
          ]
        : []),
    ];
  }, [
    filters,
    steamUserTags,
    downloadSources,
    steamGenresMapping,
    language,
    shouldShowProtonFeatures,
    t,
    tagLabels,
    avoidTags,
  ]);

  const filterSections = useMemo(() => {
    return [
      {
        title: t("genres"),
        items: steamGenresFilterItems,
        key: "genres",
      },
      {
        title: t("tags"),
        items: steamUserTagsFilterItems,
        key: "tags",
      },
      {
        title: t("download_sources"),
        items: downloadSources
          .filter((source) => source.fingerprint)
          .map((source) => ({
            label: source.name,
            value: source.fingerprint!,
            checked: filters.downloadSourceFingerprints.includes(
              source.fingerprint!
            ),
          })),
        key: "downloadSourceFingerprints",
      },
    ];
  }, [
    downloadSources,
    filters.downloadSourceFingerprints,
    steamGenresFilterItems,
    steamUserTagsFilterItems,
    t,
  ]);

  const activeGroupedFilters =
    mode === "classics" ? classicsGroupedFilters : groupedFilters;
  const selectedFiltersCount = activeGroupedFilters.length;

  const sortOptions = useMemo(
    () => [
      {
        key: "popularity:desc",
        value: "popularity:desc",
        label: t("sort_popularity"),
      },
      {
        key: "releaseDate:desc",
        value: "releaseDate:desc",
        label: t("sort_newest"),
      },
      {
        key: "releaseDate:asc",
        value: "releaseDate:asc",
        label: t("sort_oldest"),
      },
      {
        key: "alphabetical:asc",
        value: "alphabetical:asc",
        label: t("sort_title_asc"),
      },
      {
        key: "alphabetical:desc",
        value: "alphabetical:desc",
        label: t("sort_title_desc"),
      },
      {
        key: "bestRated:desc",
        value: "bestRated:desc",
        label: t("sort_best_rated"),
      },
      {
        key: "hydraScore:desc",
        value: "hydraScore:desc",
        label: t("sort_popular_on_hydra"),
      },
      {
        key: "reviewScore:desc",
        value: "reviewScore:desc",
        label: t("sort_most_reviewed"),
      },
    ],
    [t]
  );

  const selectedSortValue = `${filters.sortBy}:${filters.sortOrder}`;

  const rowDetails = useCatalogueRowDetails(
    mode === "modern" && !showSkeleton ? visibleResults : []
  );
  const effectiveView = mode === "modern" ? view : "list";

  // AnkerGames and local sources aren't in a result's downloadSources, so
  // ask which of the shown games they can download, for the Download button.
  const [locallyDownloadable, setLocallyDownloadable] = useState<Set<string>>(
    () => new Set()
  );
  useEffect(() => {
    if (mode !== "modern" || visibleResults.length === 0) return;
    let cancelled = false;
    window.electron
      .hasLocalSourceRepacks(visibleResults.map((game) => game.title))
      .then((found) => {
        if (cancelled) return;
        setLocallyDownloadable(
          new Set(
            visibleResults
              .filter((_game, index) => found[index])
              .map((game) => catalogueKey(game))
          )
        );
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [mode, visibleResults]);

  const protonThresholdValue =
    protonCompatibilityThresholds.find((threshold) =>
      areSameValues(threshold.values, filters.protondbSupportBadges)
    )?.value ?? "";
  const isDeckCompatible = areSameValues(filters.deckCompatibility, [
    "playable",
    "verified",
  ]);

  return (
    <div className="catalogue__browse">
      <ClassicsOnboardingModal
        visible={showClassicsOnboarding}
        onClose={() => setShowClassicsOnboarding(false)}
      />
      <div className="catalogue__toolbar">
        <div className="catalogue__header-row">
          <span className="catalogue__result-count">
            {t(
              backend === "hydra-filtered"
                ? "result_count_about"
                : "result_count",
              { resultCount: formatNumber(itemsCount) }
            )}
            {backend !== "hydra" && mode === "modern" && (
              <span
                className="catalogue__result-source"
                title={t(`browse_backend_${backend}_hint`)}
              >
                {t(`browse_backend_${backend}`)}
              </span>
            )}
          </span>

          <div className="catalogue__sort-inline">
            {isNarrow && (
              <Button
                type="button"
                theme="outline"
                onClick={() => setIsDrawerOpen(true)}
              >
                <FilterIcon size={14} />
                {t("filters_button", {
                  filterCount: formatNumber(selectedFiltersCount),
                })}
              </Button>
            )}
            <SegmentedControl
              label={t("mode_modern_games") + " / " + t("mode_classics")}
              value={mode}
              options={[
                {
                  value: "modern",
                  label: t("mode_modern_games"),
                  icon: <DeviceDesktopIcon size={14} />,
                },
                {
                  value: "classics",
                  label: t("mode_classics"),
                  icon: <ClassicsIcon size={16} />,
                },
              ]}
              onChange={(next) => dispatch(setMode(next))}
            />
            <span className="catalogue__sort-label">{t("sort_by")}</span>
            <SelectField
              theme="dark"
              className="catalogue__sort-select"
              value={
                sortValues.includes(selectedSortValue as CatalogueSortValue)
                  ? selectedSortValue
                  : "popularity:desc"
              }
              options={sortOptions}
              onChange={(event) => {
                const [sortBy, sortOrder] = event.target.value.split(":") as [
                  CatalogueSearchPayload["sortBy"],
                  CatalogueSearchPayload["sortOrder"],
                ];

                dispatch(setFilters({ sortBy, sortOrder }));
              }}
            />
            {mode === "modern" && (
              <SegmentedControl
                label={t("view_list") + " / " + t("view_grid")}
                value={view}
                options={[
                  {
                    value: "list",
                    label: t("view_list"),
                    icon: <ListUnorderedIcon size={14} />,
                  },
                  {
                    value: "grid",
                    label: t("view_grid"),
                    icon: <TableIcon size={14} />,
                  },
                ]}
                onChange={handleViewChange}
              />
            )}
          </div>
        </div>

        {selectedFiltersCount > 0 && (
          <div className="catalogue__header-row catalogue__header-row--filters">
            <span className="catalogue__active-filters-label">
              {t("active_filters")}
            </span>

            <div className="catalogue__filters-wrapper">
              <ul className="catalogue__filters-list">
                {activeGroupedFilters.map((filter) => (
                  <li key={`${filter.key}-${filter.value}`}>
                    <FilterItem
                      filter={filter.label ?? ""}
                      filterType={filter.filterType}
                      category={filter.category}
                      onRemove={() => {
                        if (filter.value === "range") {
                          dispatch(setFilters({ releaseYear: undefined }));
                          return;
                        }

                        if (filter.value === "threshold") {
                          dispatch(setFilters({ [filter.key]: [] }));
                          return;
                        }

                        if (filter.value === "toggle") {
                          dispatch(setFilters({ [filter.key]: false }));
                          return;
                        }

                        const currentValues =
                          (filters[filter.key] as
                            | (string | number)[]
                            | undefined) ?? [];

                        dispatch(
                          setFilters({
                            [filter.key]: currentValues.filter(
                              (item) => item !== filter.value
                            ),
                          })
                        );
                      }}
                    />
                  </li>
                ))}
              </ul>
            </div>

            <Button
              type="button"
              theme="outline"
              className="catalogue__clear-all-button"
              onClick={() => dispatch(setFilters(clearAllCategoryFilters))}
            >
              {t("clear_filters", {
                filterCount: formatNumber(selectedFiltersCount),
              })}
            </Button>
          </div>
        )}
      </div>

      <div
        className={cn("catalogue__content", {
          "catalogue__content--single": isNarrow,
        })}
      >
        <div className="catalogue__main">
          <div
            className={cn("catalogue__games-container", {
              "catalogue__games-container--classics": mode === "classics",
              "catalogue__games-container--grid": effectiveView === "grid",
            })}
          >
            {showSkeleton ? (
              <SkeletonTheme baseColor="#1c1c1c" highlightColor="#444">
                {Array.from({ length: PAGE_SIZE }).map((_, i) =>
                  mode === "modern" && effectiveView === "grid" ? (
                    <StoreGameCardSkeleton key={i} size="grid" />
                  ) : (
                    <Skeleton
                      key={i}
                      className={cn("catalogue__skeleton", {
                        "catalogue__skeleton--classics": mode === "classics",
                      })}
                    />
                  )
                )}
              </SkeletonTheme>
            ) : searchFailed ? (
              <p className="catalogue__search-error">
                {t(
                  searchError === "rate-limited"
                    ? "search_rate_limited"
                    : "search_failed"
                )}
              </p>
            ) : mode === "classics" ? (
              visibleResults.map((game) => (
                <GameItemClassics
                  key={game.id}
                  game={game}
                  libraryState={libraryStates.get(catalogueKey(game))}
                />
              ))
            ) : (
              visibleResults.map((game) => {
                const key = catalogueKey(game);
                const props = {
                  game,
                  facts: rowDetails.get(key),
                  libraryState: libraryStates.get(key),
                  sources: game.downloadSources,
                  canDownload:
                    game.downloadSources.length > 0 ||
                    locallyDownloadable.has(key),
                };

                return effectiveView === "grid" ? (
                  <StoreGameCard key={game.id} size="grid" {...props} />
                ) : (
                  <StoreGameRow key={game.id} {...props} />
                );
              })
            )}

            {!showSkeleton && !searchFailed && results.length > 0 && (
              <div className="catalogue__load-more">
                <span className="catalogue__result-count">
                  {t("showing_count", {
                    shown: formatNumber(results.length),
                    total: formatNumber(itemsCount),
                  })}
                </span>
                {results.length < itemsCount && (
                  <Button
                    type="button"
                    theme="outline"
                    onClick={loadMore}
                    disabled={isLoadingMore}
                  >
                    {t("load_more")}
                  </Button>
                )}
              </div>
            )}
          </div>
        </div>

        {isNarrow && isDrawerOpen && (
          <button
            type="button"
            className="catalogue__drawer-backdrop"
            aria-label={t("filters_close")}
            onClick={() => setIsDrawerOpen(false)}
          />
        )}
        <div
          className={cn("catalogue__filters-container", {
            "catalogue__filters-container--drawer": isNarrow,
            "catalogue__filters-container--open": isNarrow && isDrawerOpen,
          })}
          role={isNarrow ? "dialog" : undefined}
          aria-label={isNarrow ? t("filters") : undefined}
        >
          {isNarrow && (
            <div className="catalogue__drawer-header">
              <h3>{t("filters")}</h3>
              <Button
                type="button"
                theme="outline"
                onClick={() => setIsDrawerOpen(false)}
              >
                {t("filters_close")}
              </Button>
            </div>
          )}
          <div className="catalogue__filters-sections">
            {mode === "modern" && shouldShowProtonFeatures && (
              <Suspense fallback={null}>
                <ProtonCompatibilitySection
                  title={t("protondb")}
                  protonSliderLabel={t("protondb_minimum")}
                  deckSliderLabel={t("steam_deck_minimum")}
                  protonOptions={[
                    { value: "", label: t("filter_any") },
                    ...protonCompatibilityThresholds.map((threshold) => ({
                      value: threshold.value,
                      label: t(threshold.labelKey),
                      tier: threshold.tier,
                    })),
                  ]}
                  protonValue={protonThresholdValue}
                  deckChecked={isDeckCompatible}
                  deckLabel={t("steam_deck_compatible")}
                  onProtonChange={(value) => {
                    const nextThreshold = protonCompatibilityThresholds.find(
                      (threshold) => threshold.value === value
                    );

                    dispatch(
                      setFilters({
                        protondbSupportBadges: nextThreshold
                          ? [...nextThreshold.values]
                          : [],
                      })
                    );
                  }}
                  onDeckChange={(checked) => {
                    dispatch(
                      setFilters({
                        deckCompatibility: checked
                          ? ["playable", "verified"]
                          : [],
                      })
                    );
                  }}
                />
              </Suspense>
            )}

            {mode === "modern" && (
              <Suspense fallback={null}>
                <ReleaseYearSection
                  title={t("release_year")}
                  value={filters.releaseYear}
                  onChange={(value) =>
                    dispatch(setFilters({ releaseYear: value }))
                  }
                />
              </Suspense>
            )}

            {mode === "modern" && (
              <SavedSearches
                filters={filters}
                onApply={(saved) => dispatch(setFilters(saved))}
              />
            )}

            {mode === "modern" && (
              <SidebarSection
                title={t("exclude_tags")}
                defaultOpen={
                  (filters.excludeTags?.length ?? 0) > 0 ||
                  !!filters.useAvoidList
                }
              >
                <div className="catalogue__extra-section">
                  <TagPicker
                    value={filters.excludeTags ?? []}
                    onChange={(excludeTags) =>
                      dispatch(setFilters({ excludeTags }))
                    }
                    labels={tagLabels}
                    placeholder={t("exclude_tags_placeholder")}
                    label={t("exclude_tags")}
                  />
                  <CheckboxField
                    label={t("use_avoid_list", { count: avoidTags.length })}
                    checked={!!filters.useAvoidList}
                    disabled={avoidTags.length === 0}
                    onChange={(event) =>
                      dispatch(
                        setFilters({ useAvoidList: event.target.checked })
                      )
                    }
                  />
                </div>
              </SidebarSection>
            )}

            {mode === "modern" && (
              <SidebarSection
                title={t("players")}
                defaultOpen={(filters.players?.length ?? 0) > 0}
              >
                <div className="catalogue__extra-section">
                  {BROWSE_PLAYERS.map((player) => (
                    <CheckboxField
                      key={player}
                      label={t(`players_${player}`)}
                      checked={(filters.players ?? []).includes(player)}
                      onChange={(event) => {
                        const current = filters.players ?? [];
                        dispatch(
                          setFilters({
                            players: event.target.checked
                              ? [...current, player]
                              : current.filter((entry) => entry !== player),
                          })
                        );
                      }}
                    />
                  ))}
                </div>
              </SidebarSection>
            )}

            {mode === "modern" &&
              filterSections.map((section) => (
                <FilterSection
                  key={section.key}
                  title={section.title}
                  onClear={() => dispatch(setFilters({ [section.key]: [] }))}
                  defaultOpen={section.key === "tags"}
                  countHint={
                    section.key === "tags" || section.key === "genres"
                      ? t("facet_count_hint")
                      : undefined
                  }
                  onSelect={(value) => {
                    if (filters[section.key].includes(value)) {
                      dispatch(
                        setFilters({
                          [section.key]: filters[
                            section.key as
                              | "genres"
                              | "tags"
                              | "downloadSourceFingerprints"
                              | "developers"
                              | "publishers"
                              | "protondbSupportBadges"
                              | "deckCompatibility"
                          ].filter((item) => item !== value),
                        })
                      );
                    } else {
                      dispatch(
                        setFilters({
                          [section.key]: [...filters[section.key], value],
                        })
                      );
                    }
                  }}
                  items={section.items}
                />
              ))}

            {mode === "classics" &&
              classicsFilterSections.map((section) => {
                const currentValues =
                  section.key === "platforms"
                    ? classicsPlatforms
                    : (filters[section.key] as string[]);

                return (
                  <FilterSection
                    key={section.key}
                    title={section.title}
                    onClear={() => dispatch(setFilters({ [section.key]: [] }))}
                    onSelect={(value) => {
                      const stringValue = String(value);
                      const next = currentValues.includes(stringValue)
                        ? currentValues.filter((item) => item !== stringValue)
                        : [...currentValues, stringValue];

                      dispatch(setFilters({ [section.key]: next }));
                    }}
                    items={section.items}
                    groups={
                      section.key === "platforms"
                        ? classicsPlatformGroups
                        : undefined
                    }
                  />
                );
              })}

            {(mode === "modern" || mode === "classics") && (
              <>
                <FacetSearchSection
                  title={t("developers")}
                  placeholder={t("developers_search")}
                  names={
                    mode === "modern"
                      ? steamDevelopers
                      : launchboxFilters.developers
                  }
                  selected={filters.developers}
                  fromLibrary={
                    mode === "modern" ? (libraryFacets?.developers ?? []) : []
                  }
                  onChange={(developers) =>
                    dispatch(setFilters({ developers }))
                  }
                />
                <FacetSearchSection
                  title={t("publishers")}
                  placeholder={t("publishers_search")}
                  names={
                    mode === "modern"
                      ? steamPublishers
                      : launchboxFilters.publishers
                  }
                  selected={filters.publishers}
                  fromLibrary={
                    mode === "modern" ? (libraryFacets?.publishers ?? []) : []
                  }
                  format={decodeHTML}
                  onChange={(publishers) =>
                    dispatch(setFilters({ publishers }))
                  }
                />
              </>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
