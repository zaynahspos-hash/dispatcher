import { useMemo } from 'react'
import { 
  BookedParcel, 
  StatusFilterType, 
  SourceFilterType, 
  SearchScopeType,
  getStatusCategory, 
  getParcelDateStr
} from '../components/history/types'

interface UseBookedHistoryFilterProps {
  history: BookedParcel[]
  statusFilter: StatusFilterType
  sourceFilter?: SourceFilterType
  searchQuery: string
  searchScope?: SearchScopeType
  searchExclude?: boolean
  searchIncludes?: string[]
  searchExcludes?: string[]
  fromDate: string
  toDate: string
  statusSelect: string
  pickupFilter: string
  whatsappFilter?: 'all' | 'pending' | 'sent'
  isWhatsAppSent?: (tracking: string, id?: string) => boolean
}

// Normalize Pakistani phone digits so 0300..., 92300..., and 300... match uniformly
function normalizePhoneDigits(val?: string): string {
  const digits = (val || '').replace(/\D/g, '')
  if (digits.startsWith('92') && digits.length >= 11) {
    return '0' + digits.slice(2)
  }
  return digits
}

function matchesPhone(itemPhone: string | undefined, queryLower: string, queryDigits: string): boolean {
  const raw = (itemPhone || '').toLowerCase()
  if (raw.includes(queryLower)) return true
  if (queryDigits.length < 3) return false
  const itemRawDigits = (itemPhone || '').replace(/\D/g, '')
  const itemNorm = normalizePhoneDigits(itemPhone)
  const queryNorm = queryDigits.startsWith('92') && queryDigits.length >= 11 ? '0' + queryDigits.slice(2) : queryDigits
  return (
    itemRawDigits.includes(queryDigits) ||
    itemNorm.includes(queryNorm)
  )
}

// Check single term match against item and field scope
export function checkItemMatchesTerm(item: BookedParcel, term: string, scope: SearchScopeType | string = 'all'): boolean {
  if (!term || !term.trim()) return false
  const q = term.toLowerCase().trim()
  const cleanDigits = q.replace(/\D/g, '')
  const s = (scope || 'all').toLowerCase().trim()

  if (s === 'name' || s === 'customername' || s === 'customer') {
    return (item.name || '').toLowerCase().includes(q)
  } else if (s === 'phone' || s === 'customerphone') {
    return matchesPhone(item.phone, q, cleanDigits)
  } else if (s === 'reference' || s === 'orderref' || s === 'order#' || s === 'id') {
    return (item.id || '').toLowerCase().includes(q)
  } else if (s === 'tracking' || s === 'trackingnumber' || s === 'cn') {
    return (item.tracking || '').toLowerCase().includes(q)
  } else {
    // 'all': match order id, tracking, customer name, phone, destination city, or delivery address
    return (
      (item.id || '').toLowerCase().includes(q) ||
      (item.tracking || '').toLowerCase().includes(q) ||
      (item.name || '').toLowerCase().includes(q) ||
      matchesPhone(item.phone, q, cleanDigits) ||
      (item.city || '').toLowerCase().includes(q) ||
      (item.address || '').toLowerCase().includes(q)
    )
  }
}

// Reusable multi-criteria search predicate (includes + excludes + live query)
export function matchesSearchCriteria(
  item: BookedParcel,
  query?: string,
  scope: SearchScopeType | string = 'all',
  exclude: boolean = false,
  includes: string[] = [],
  excludes: string[] = []
): boolean {
  // 1. Strict Exclude Check: If item matches ANY pinned exclude, reject immediately
  if (excludes && excludes.length > 0) {
    for (const ex of excludes) {
      if (checkItemMatchesTerm(item, ex, scope)) {
        return false
      }
    }
  }

  // 2. Active Query Exclude Mode: If searchExclude toggle is ON with active typed query
  const q = (query || '').trim()
  if (exclude && q) {
    if (checkItemMatchesTerm(item, q, scope)) {
      return false
    }
  }

  // 3. Includes Check
  const hasIncludes = Boolean(includes && includes.length > 0)
  const hasLiveQuery = Boolean(!exclude && q)

  if (hasIncludes) {
    // Match ANY of the pinned includes OR the currently typed query
    const matchesAnyInclude = includes.some(inc => checkItemMatchesTerm(item, inc, scope))
    if (matchesAnyInclude) return true
    if (hasLiveQuery && checkItemMatchesTerm(item, q, scope)) return true
    return false
  }

  // 4. If no pinned includes, check active live query if present
  if (hasLiveQuery) {
    return checkItemMatchesTerm(item, q, scope)
  }

  return true
}

function matchesDateRange(bookingDate?: string, fromDate?: string, toDate?: string): boolean {
  if (!fromDate && !toDate) return true
  const itemDate = getParcelDateStr(bookingDate)
  if (fromDate && (!itemDate || itemDate < fromDate)) return false
  if (toDate && (!itemDate || itemDate > toDate)) return false
  return true
}

function matchesCity(city?: string, pickupFilter?: string): boolean {
  if (!pickupFilter || pickupFilter === 'all') return true
  return (city || '').toUpperCase().trim() === pickupFilter.toUpperCase().trim()
}

function matchesSource(source?: string, sourceFilter?: SourceFilterType): boolean {
  if (!sourceFilter || sourceFilter === 'all') return true
  const itemSource = source || 'app'
  return itemSource === sourceFilter
}

function matchesSelectStatus(status: string, tracking: string, hasLoadSheet: boolean, statusSelect?: string): boolean {
  if (!statusSelect || statusSelect === 'all') return true
  const cat = getStatusCategory(status, tracking, hasLoadSheet).toLowerCase()
  const sel = statusSelect.toLowerCase().replace(/[\s\-_]/g, '')

  if (sel === 'intransit' || sel === 'transit') return cat === 'intransit'
  if (sel === 'actionrequired' || sel === 'underreview' || sel === 'advice') return cat === 'action_required'
  if (sel === 'outfordelivery') return cat === 'out_for_delivery'
  if (sel === 'pendingloadsheet' || sel === 'unbooked') return cat === 'pending_loadsheet'
  if (sel === 'booked' || sel === 'manifested') return cat === 'booked'
  if (sel === 'delivered') return cat === 'delivered'
  if (sel === 'returned') return cat === 'returned'
  if (sel === 'cancelled' || sel === 'canceled') return cat === 'cancelled'

  return cat.replace(/[\s\-_]/g, '') === sel
}

function matchesWhatsApp(h: BookedParcel, whatsappFilter?: 'all' | 'pending' | 'sent', isWhatsAppSent?: (tracking: string, id?: string) => boolean): boolean {
  if (!whatsappFilter || whatsappFilter === 'all') return true
  const sent = Boolean(h.whatsapp_sent || h.whatsappSent || (isWhatsAppSent && isWhatsAppSent(h.tracking, h.id)))
  if (whatsappFilter === 'sent' && !sent) return false
  if (whatsappFilter === 'pending' && sent) return false
  return true
}

export function useBookedHistoryFilter({
  history,
  statusFilter,
  sourceFilter = 'all',
  searchQuery,
  searchScope = 'all',
  searchExclude = false,
  searchIncludes = [],
  searchExcludes = [],
  fromDate,
  toDate,
  statusSelect,
  pickupFilter,
  whatsappFilter = 'all',
  isWhatsAppSent
}: UseBookedHistoryFilterProps) {
  // Dynamic counts for status tabs, source origins, and WhatsApp alerts
  // Fully reactive to the active search query, date scope, pickup city, and peer filters
  const { counts, sourceCounts } = useMemo(() => {
    // 1. Status Tabs Scope: Filtered by date range, search query/scope, city, source, and WhatsApp
    const statusScopedHistory = history.filter(h => {
      if (!matchesDateRange(h.bookingDate, fromDate, toDate)) return false
      if (!matchesSearchCriteria(h, searchQuery, searchScope, searchExclude, searchIncludes, searchExcludes)) return false
      if (!matchesCity(h.city, pickupFilter)) return false
      if (!matchesSource(h.source, sourceFilter)) return false
      if (!matchesWhatsApp(h, whatsappFilter, isWhatsAppSent)) return false
      return true
    })

    const all = statusScopedHistory.length
    let pendingLoadsheet = 0
    let booked = 0
    let inTransit = 0
    let outForDelivery = 0
    let actionRequired = 0
    let delivered = 0
    let returned = 0
    let cancelled = 0

    statusScopedHistory.forEach(h => {
      const cat = getStatusCategory(h.status, h.tracking, Boolean(h.hasLoadSheet || (h as any).has_load_sheet))
      if (cat === 'pending_loadsheet') pendingLoadsheet++
      else if (cat === 'booked') booked++
      else if (cat === 'intransit') inTransit++
      else if (cat === 'out_for_delivery') outForDelivery++
      else if (cat === 'action_required') actionRequired++
      else if (cat === 'delivered') delivered++
      else if (cat === 'returned') returned++
      else if (cat === 'cancelled') cancelled++
    })

    // 2. Source Counts Scope: Filtered by date range, search query/scope, city, status, and WhatsApp
    const sourceScopedHistory = history.filter(h => {
      if (!matchesDateRange(h.bookingDate, fromDate, toDate)) return false
      if (!matchesSearchCriteria(h, searchQuery, searchScope, searchExclude, searchIncludes, searchExcludes)) return false
      if (!matchesCity(h.city, pickupFilter)) return false
      if (!matchesWhatsApp(h, whatsappFilter, isWhatsAppSent)) return false

      if (statusFilter !== 'all') {
        const cat = getStatusCategory(h.status, h.tracking, Boolean(h.hasLoadSheet || (h as any).has_load_sheet))
        if (cat !== statusFilter) return false
      }
      if (!matchesSelectStatus(h.status, h.tracking, Boolean(h.hasLoadSheet || (h as any).has_load_sheet), statusSelect)) return false
      return true
    })

    let srcApp = 0
    let srcPortal = 0
    sourceScopedHistory.forEach(h => {
      const src = h.source || 'app'
      if (src === 'postex_portal') {
        srcPortal++
      } else {
        srcApp++
      }
    })

    // 3. WhatsApp Counts Scope: Filtered by date, search, city, source, and status (excluding whatsappFilter)
    const waScopedHistory = history.filter(h => {
      if (!matchesDateRange(h.bookingDate, fromDate, toDate)) return false
      if (!matchesSearchCriteria(h, searchQuery, searchScope, searchExclude, searchIncludes, searchExcludes)) return false
      if (!matchesCity(h.city, pickupFilter)) return false
      if (!matchesSource(h.source, sourceFilter)) return false

      if (statusFilter !== 'all') {
        const cat = getStatusCategory(h.status, h.tracking, Boolean(h.hasLoadSheet || (h as any).has_load_sheet))
        if (cat !== statusFilter) return false
      }
      if (!matchesSelectStatus(h.status, h.tracking, Boolean(h.hasLoadSheet || (h as any).has_load_sheet), statusSelect)) return false
      return true
    })

    let scopedWaSent = 0
    let scopedWaPending = 0
    waScopedHistory.forEach(h => {
      const sent = Boolean(h.whatsapp_sent || h.whatsappSent || (isWhatsAppSent && isWhatsAppSent(h.tracking, h.id)))
      if (sent) scopedWaSent++
      else scopedWaPending++
    })

    return { 
      counts: { 
        all, 
        pendingLoadsheet, 
        booked, 
        inTransit, 
        outForDelivery,
        actionRequired, 
        delivered, 
        returned, 
        cancelled, 
        waAll: waScopedHistory.length,
        waSent: scopedWaSent, 
        waPending: scopedWaPending 
      },
      sourceCounts: {
        all: sourceScopedHistory.length,
        app: srcApp,
        portal: srcPortal
      }
    }
  }, [history, fromDate, toDate, searchQuery, searchScope, searchExclude, searchIncludes, searchExcludes, pickupFilter, sourceFilter, statusFilter, statusSelect, whatsappFilter, isWhatsAppSent])

  // Filter and sort logic for displayed parcels manifest
  const filteredParcels = useMemo(() => {
    return history.filter(item => {
      // 1. Source Origin Filter
      if (!matchesSource(item.source, sourceFilter)) return false

      // 2. Status Milestone Filter
      if (statusFilter !== 'all') {
        const cat = getStatusCategory(item.status, item.tracking, Boolean(item.hasLoadSheet || (item as any).has_load_sheet))
        if (cat !== statusFilter) return false
      }

      // 3. Search Query with Field Scope (all | name | phone | reference | tracking) & Multi-include/exclude modes
      if (!matchesSearchCriteria(item, searchQuery, searchScope, searchExclude, searchIncludes, searchExcludes)) return false

      // 4. Date Range Filter
      if (!matchesDateRange(item.bookingDate, fromDate, toDate)) return false

      // 5. Select dropdown status filter
      if (!matchesSelectStatus(item.status, item.tracking, Boolean(item.hasLoadSheet || (item as any).has_load_sheet), statusSelect)) return false

      // 6. City / Pickup Filter
      if (!matchesCity(item.city, pickupFilter)) return false

      // 7. WhatsApp Alert Sent / Pending Filter
      if (!matchesWhatsApp(item, whatsappFilter, isWhatsAppSent)) return false

      return true
    }).sort((a, b) => new Date(b.bookingDate).getTime() - new Date(a.bookingDate).getTime())
  }, [history, statusFilter, sourceFilter, searchQuery, searchScope, searchExclude, searchIncludes, searchExcludes, fromDate, toDate, statusSelect, pickupFilter, whatsappFilter, isWhatsAppSent])

  return { counts, sourceCounts, filteredParcels }
}

