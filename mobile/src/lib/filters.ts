// The list's filters and sorts live in ../shared so the web app and this app agree on which
// devices a choice shows. Re-exported here under the names the app already uses.
export {
  NO_CRITERIA,
  SORT_LABELS,
  UNASSIGNED,
  filterDevices,
  filterOptions,
  hasActiveFilters,
  sortDevices,
  type Criteria,
  type FilterOption as Option,
  type SortBy,
} from '@mattervault/shared';
