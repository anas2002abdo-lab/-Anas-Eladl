import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import * as XLSX from 'xlsx';
import {
  AlertCircle,
  ArrowDown,
  ArrowUp,
  Barcode,
  Check,
  ChevronLeft,
  ChevronRight,
  Download,
  FileSpreadsheet,
  Layers,
  Loader2,
  Percent,
  RefreshCw,
  RotateCcw,
  Search,
  Table2,
  Upload,
  Zap,
} from 'lucide-react';
import { api } from '../lib/api.ts';
import type { CategoryRecord, Language, MerchantRecord } from '../shared/types.ts';

type RapidMode = 'grid' | 'rapid' | 'bulk' | 'excel';
type FilterKind = 'all' | 'on_sale' | 'zero_price' | 'unavailable';
type BulkMode =
  | 'percent_increase'
  | 'percent_decrease'
  | 'fixed_increase'
  | 'fixed_decrease'
  | 'set_sale_percent'
  | 'clear_sale';
type RoundingStep = 'none' | '0.5' | '1' | '5';
type RowSaveState = 'idle' | 'saving' | 'saved' | 'error';

interface RapidProductRow {
  id: string;
  merchant_id: string;
  merchant_name: string;
  category_id: string;
  category_name: string;
  product_code: string;
  barcode: string;
  merchant_sku: string;
  name_ar: string;
  name_en: string;
  base_price: number;
  sale_price: number | null;
  discount_pct: number;
  is_offer: boolean;
  is_available: boolean;
  stock_quantity: number;
  updated_at: string;
}

interface UndoItem {
  product_id: string;
  name_ar: string;
  prev_base_price: number;
  prev_sale_price: number | null;
  prev_is_available: boolean;
  next_base_price: number;
  next_sale_price: number | null;
  next_is_available: boolean;
}

interface UndoBatch {
  id: string;
  label: string;
  timestamp: string;
  items: UndoItem[];
}

interface Props {
  lang: Language;
  merchants: MerchantRecord[];
  categories: CategoryRecord[];
  onNotify: (msg: string) => void;
  onPricesChanged?: () => void;
}

export const RapidPricingSection: React.FC<Props> = ({
  lang,
  merchants,
  categories,
  onNotify,
  onPricesChanged,
}) => {
  const isAr = lang === 'ar';

  const [mode, setMode] = useState<RapidMode>('grid');
  const [merchantId, setMerchantId] = useState<string>('all');
  const [categoryId, setCategoryId] = useState<string>('all');
  const [filterKind, setFilterKind] = useState<FilterKind>('all');
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [debouncedQuery, setDebouncedQuery] = useState<string>('');
  const [page, setPage] = useState<number>(1);
  const [totalPages, setTotalPages] = useState<number>(1);
  const [totalCount, setTotalCount] = useState<number>(0);
  const [summary, setSummary] = useState({
    total_products: 0,
    on_sale_count: 0,
    zero_price_count: 0,
    unavailable_count: 0,
  });

  const [items, setItems] = useState<RapidProductRow[]>([]);
  const [loading, setLoading] = useState<boolean>(false);

  // Per-row drafts & save states for Excel-style Inline Grid
  const [drafts, setDrafts] = useState<Record<string, { base: string; sale: string }>>({});
  const [rowStatus, setRowStatus] = useState<Record<string, { state: RowSaveState; error?: string }>>({});
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());

  // Session Undo stack
  const [undoStack, setUndoStack] = useState<UndoBatch[]>([]);
  const [undoBusy, setUndoBusy] = useState<boolean>(false);

  // Refs for keyboard Enter -> Next Row focus
  const baseInputRefs = useRef<Record<string, HTMLInputElement | null>>({});
  const saleInputRefs = useRef<Record<string, HTMLInputElement | null>>({});

  // Rapid Search / Barcode Entry mode state
  const [rapidQuery, setRapidQuery] = useState<string>('');
  const [rapidMatches, setRapidMatches] = useState<RapidProductRow[]>([]);
  const [rapidLoading, setRapidLoading] = useState<boolean>(false);
  const [rapidSelected, setRapidSelected] = useState<RapidProductRow | null>(null);
  const [rapidBaseInput, setRapidBaseInput] = useState<string>('');
  const [rapidSaleInput, setRapidSaleInput] = useState<string>('');
  const [rapidSaving, setRapidSaving] = useState<boolean>(false);
  const [rapidHistory, setRapidHistory] = useState<UndoItem[]>([]);
  const rapidSearchRef = useRef<HTMLInputElement | null>(null);
  const rapidPriceRef = useRef<HTMLInputElement | null>(null);

  // Bulk Adjustment mode state
  const [bulkMode, setBulkMode] = useState<BulkMode>('percent_increase');
  const [bulkValue, setBulkValue] = useState<string>('5');
  const [bulkRounding, setBulkRounding] = useState<RoundingStep>('0.5');
  const [bulkReason, setBulkReason] = useState<string>('');
  const [bulkPreviewing, setBulkPreviewing] = useState<boolean>(false);
  const [bulkApplying, setBulkApplying] = useState<boolean>(false);
  const [bulkPreview, setBulkPreview] = useState<{
    total_matched: number;
    changed_count: number;
    avg_diff_pct: number;
    sample: Array<{
      id: string;
      name_ar: string;
      merchant_name: string;
      prev_base_price: number;
      next_base_price: number;
      prev_sale_price: number | null;
      next_sale_price: number | null;
      diff_amount: number;
      diff_pct: number;
    }>;
  } | null>(null);

  // Excel Export & Diff Re-Import state
  const [excelFileName, setExcelFileName] = useState<string>('');
  const [excelPasteText, setExcelPasteText] = useState<string>('');
  const [excelPreviewing, setExcelPreviewing] = useState<boolean>(false);
  const [excelApplying, setExcelApplying] = useState<boolean>(false);
  const [excelPreview, setExcelPreview] = useState<{
    total_rows: number;
    changed_count: number;
    unchanged_count: number;
    not_found_count: number;
    invalid_count: number;
    changes: Array<{
      product_id: string;
      name_ar: string;
      merchant_name: string;
      product_code: string;
      prev_base_price: number;
      next_base_price: number;
      prev_sale_price: number | null;
      next_sale_price: number | null;
      prev_is_available: boolean;
      next_is_available: boolean;
      diff_amount: number;
      diff_pct: number;
    }>;
    not_found_rows: Array<{ row_index: number; identifier: string }>;
    invalid_rows: Array<{ row_index: number; identifier: string; reason: string }>;
  } | null>(null);

  // Debounce grid search
  useEffect(() => {
    const t = setTimeout(() => {
      setDebouncedQuery(searchQuery.trim());
      setPage(1);
    }, 180);
    return () => clearTimeout(t);
  }, [searchQuery]);

  const loadProducts = useCallback(async () => {
    setLoading(true);
    try {
      const res = await api.getRapidPricingProducts({
        merchant_id: merchantId,
        category_id: categoryId,
        q: debouncedQuery,
        filter: filterKind,
        page,
        limit: 60,
      });
      setItems(res.items);
      setTotalCount(res.total);
      setTotalPages(res.total_pages);
      setSummary(res.summary);
      setDrafts((prev) => {
        const next: Record<string, { base: string; sale: string }> = {};
        for (const item of res.items) {
          next[item.id] = {
            base: String(item.base_price),
            sale: item.sale_price !== null ? String(item.sale_price) : '',
          };
        }
        return { ...prev, ...next };
      });
    } catch (err) {
      onNotify((err as Error).message);
    } finally {
      setLoading(false);
    }
  }, [merchantId, categoryId, debouncedQuery, filterKind, page, onNotify]);

  useEffect(() => {
    void loadProducts();
  }, [loadProducts]);

  // Rapid Barcode / Search live lookup
  useEffect(() => {
    if (mode !== 'rapid') return;
    const q = rapidQuery.trim();
    if (!q) {
      setRapidMatches([]);
      setRapidSelected(null);
      return;
    }
    const timer = setTimeout(async () => {
      setRapidLoading(true);
      try {
        const res = await api.getRapidPricingProducts({
          merchant_id: merchantId,
          category_id: categoryId,
          q,
          limit: 12,
        });
        setRapidMatches(res.items);
        if (res.items.length > 0) {
          const exact = res.items.find(
            (x) =>
              x.barcode.toLowerCase() === q.toLowerCase() ||
              x.product_code.toLowerCase() === q.toLowerCase() ||
              x.merchant_sku.toLowerCase() === q.toLowerCase() ||
              x.id === q
          );
          const target = exact || res.items[0];
          setRapidSelected(target);
          setRapidBaseInput(String(target.base_price));
          setRapidSaleInput(target.sale_price !== null ? String(target.sale_price) : '');
          if (exact) {
            setTimeout(() => {
              rapidPriceRef.current?.focus();
              rapidPriceRef.current?.select();
            }, 30);
          }
        } else {
          setRapidSelected(null);
        }
      } catch {
        // ignore transient search errors
      } finally {
        setRapidLoading(false);
      }
    }, 150);
    return () => clearTimeout(timer);
  }, [rapidQuery, mode, merchantId, categoryId]);

  const pushUndoBatch = useCallback((label: string, batchItems: UndoItem[]) => {
    if (batchItems.length === 0) return;
    const batch: UndoBatch = {
      id: `undo_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      label,
      timestamp: new Date().toLocaleTimeString('ar-EG', { hour: '2-digit', minute: '2-digit', second: '2-digit' }),
      items: batchItems,
    };
    setUndoStack((prev) => [batch, ...prev].slice(0, 20));
  }, []);

  const focusRowInput = useCallback(
    (index: number, col: 'base' | 'sale' = 'base') => {
      if (index < 0 || index >= items.length) return;
      const target = items[index];
      const el = col === 'base' ? baseInputRefs.current[target.id] : saleInputRefs.current[target.id];
      if (el) {
        el.focus();
        el.select();
      }
    },
    [items]
  );

  // Instant single-row save (Enter)
  const saveSingleRow = useCallback(
    async (
      row: RapidProductRow,
      opts?: {
        nextIndex?: number;
        col?: 'base' | 'sale';
        overrideAvailable?: boolean;
      }
    ) => {
      const draft = drafts[row.id] ?? {
        base: String(row.base_price),
        sale: row.sale_price !== null ? String(row.sale_price) : '',
      };

      const parsedBase = Number(draft.base.trim().replace(/,/g, ''));
      if (!Number.isFinite(parsedBase) || parsedBase < 0) {
        setRowStatus((prev) => ({ ...prev, [row.id]: { state: 'error', error: 'سعر غير صالح' } }));
        return;
      }
      const trimmedSale = draft.sale.trim().replace(/,/g, '');
      const parsedSale = trimmedSale === '' ? null : Number(trimmedSale);
      if (parsedSale !== null && (!Number.isFinite(parsedSale) || parsedSale < 0 || parsedSale > parsedBase)) {
        setRowStatus((prev) => ({
          ...prev,
          [row.id]: { state: 'error', error: 'سعر العرض أكبر من الأساسي' },
        }));
        return;
      }

      const nextAvail = opts?.overrideAvailable !== undefined ? opts.overrideAvailable : row.is_available;
      const unchanged =
        Math.abs(parsedBase - row.base_price) < 0.005 &&
        parsedSale === row.sale_price &&
        nextAvail === row.is_available;

      if (unchanged) {
        if (opts?.nextIndex !== undefined) {
          focusRowInput(opts.nextIndex, opts.col || 'base');
        }
        return;
      }

      setRowStatus((prev) => ({ ...prev, [row.id]: { state: 'saving' } }));
      if (opts?.nextIndex !== undefined) {
        // Move cursor immediately so user never waits for the network!
        focusRowInput(opts.nextIndex, opts.col || 'base');
      }

      try {
        const res = await api.rapidUpdateProductPrice(row.id, {
          base_price: parsedBase,
          sale_price: parsedSale,
          is_available: nextAvail,
        });
        const updated: RapidProductRow = res.product;
        setItems((prev) => prev.map((it) => (it.id === row.id ? updated : it)));
        setDrafts((prev) => ({
          ...prev,
          [row.id]: {
            base: String(updated.base_price),
            sale: updated.sale_price !== null ? String(updated.sale_price) : '',
          },
        }));
        setRowStatus((prev) => ({ ...prev, [row.id]: { state: 'saved' } }));
        pushUndoBatch(`تعديل «${row.name_ar}» (${row.base_price} ← ${updated.base_price} ج.م)`, [res.undo_item]);
        onPricesChanged?.();

        setTimeout(() => {
          setRowStatus((prev) =>
            prev[row.id]?.state === 'saved' ? { ...prev, [row.id]: { state: 'idle' } } : prev
          );
        }, 2200);
      } catch (err) {
        setRowStatus((prev) => ({
          ...prev,
          [row.id]: { state: 'error', error: (err as Error).message },
        }));
      }
    },
    [drafts, focusRowInput, onPricesChanged, pushUndoBatch]
  );

  // Instant Rapid Scan / Search Save
  const handleRapidSave = async () => {
    if (!rapidSelected || rapidSaving) return;
    const parsedBase = Number(rapidBaseInput.trim().replace(/,/g, ''));
    if (!Number.isFinite(parsedBase) || parsedBase < 0) {
      onNotify(isAr ? 'أدخل سعراً أساسياً صحيحاً' : 'Enter a valid base price');
      return;
    }
    const trimmedSale = rapidSaleInput.trim().replace(/,/g, '');
    const parsedSale = trimmedSale === '' ? null : Number(trimmedSale);
    if (parsedSale !== null && (!Number.isFinite(parsedSale) || parsedSale < 0 || parsedSale > parsedBase)) {
      onNotify(isAr ? 'سعر العرض يجب أن يكون أقل من السعر الأساسي' : 'Sale price must be less than base price');
      return;
    }

    setRapidSaving(true);
    try {
      const res = await api.rapidUpdateProductPrice(rapidSelected.id, {
        base_price: parsedBase,
        sale_price: parsedSale,
        reason: 'إدخال خاطف بالبحث/الباركود',
      });
      setRapidHistory((prev) => [res.undo_item, ...prev].slice(0, 30));
      pushUndoBatch(`إدخال خاطف «${rapidSelected.name_ar}» (${rapidSelected.base_price} ← ${parsedBase} ج.م)`, [
        res.undo_item,
      ]);
      setItems((prev) => prev.map((it) => (it.id === rapidSelected.id ? res.product : it)));
      onPricesChanged?.();
      onNotify(
        isAr
          ? `تم حفظ سعر «${rapidSelected.name_ar}» (${parsedBase} ج.م) — جاهز للمنتج التالي`
          : `Saved ${rapidSelected.name_ar} (${parsedBase} EGP)`
      );
      setRapidQuery('');
      setRapidSelected(null);
      setRapidMatches([]);
      setRapidBaseInput('');
      setRapidSaleInput('');
      setTimeout(() => rapidSearchRef.current?.focus(), 20);
    } catch (err) {
      onNotify((err as Error).message);
    } finally {
      setRapidSaving(false);
    }
  };

  // Undo handler (latest batch or specific item)
  const handleUndoItems = async (batchItems: UndoItem[], label: string, batchId?: string) => {
    if (undoBusy || batchItems.length === 0) return;
    setUndoBusy(true);
    try {
      const res = await api.undoRapidPricing({ items: batchItems, label });
      if (batchId) {
        setUndoStack((prev) => prev.filter((b) => b.id !== batchId));
      }
      onNotify(
        isAr
          ? `تم التراجع واستعادة السعر السابق لـ ${res.restored_count} منتج`
          : `Restored previous price for ${res.restored_count} products`
      );
      await loadProducts();
      onPricesChanged?.();
    } catch (err) {
      onNotify((err as Error).message);
    } finally {
      setUndoBusy(false);
    }
  };

  // Bulk Preview & Apply
  const buildCurrentScope = () => ({
    merchant_id: merchantId,
    category_id: categoryId,
    q: debouncedQuery,
    filter: filterKind,
    product_ids: selectedIds.size > 0 ? Array.from(selectedIds) : undefined,
  });

  const handleBulkPreview = async () => {
    setBulkPreviewing(true);
    try {
      const res = await api.previewRapidBulkPricing({
        scope: buildCurrentScope(),
        mode: bulkMode,
        value: bulkMode === 'clear_sale' ? 0 : Number(bulkValue || 0),
        rounding: bulkRounding,
      });
      setBulkPreview(res);
    } catch (err) {
      onNotify((err as Error).message);
    } finally {
      setBulkPreviewing(false);
    }
  };

  const handleBulkApply = async () => {
    setBulkApplying(true);
    try {
      const res = await api.applyRapidBulkPricing({
        scope: buildCurrentScope(),
        mode: bulkMode,
        value: bulkMode === 'clear_sale' ? 0 : Number(bulkValue || 0),
        rounding: bulkRounding,
        reason: bulkReason.trim() || undefined,
      });
      pushUndoBatch(`تعديل جماعي (${res.updated_count} منتج)`, res.undo_items);
      setBulkPreview(null);
      setSelectedIds(new Set());
      onNotify(
        isAr
          ? `تم تطبيق التعديل الجماعي على ${res.updated_count} منتج بنجاح — يمكنك التراجع بضغطة زر`
          : `Updated ${res.updated_count} products`
      );
      await loadProducts();
      onPricesChanged?.();
    } catch (err) {
      onNotify((err as Error).message);
    } finally {
      setBulkApplying(false);
    }
  };

  // Excel File Upload -> Diff Preview
  const handleExcelFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setExcelFileName(file.name);
    setExcelPreviewing(true);
    try {
      const buf = await file.arrayBuffer();
      const wb = XLSX.read(buf, { type: 'array' });
      const firstSheet = wb.Sheets[wb.SheetNames[0]];
      const rows = XLSX.utils.sheet_to_json<Record<string, unknown>>(firstSheet, { defval: '' });
      const res = await api.previewRapidExcelPricing({
        rows,
        merchant_id: merchantId,
      });
      setExcelPreview(res);
    } catch (err) {
      onNotify((err as Error).message || 'تعذر قراءة ملف Excel');
    } finally {
      setExcelPreviewing(false);
    }
  };

  const handleExcelPastePreview = async () => {
    if (!excelPasteText.trim()) return;
    setExcelPreviewing(true);
    setExcelFileName('لصق سريع من جدول');
    try {
      const res = await api.previewRapidExcelPricing({
        raw_text: excelPasteText,
        merchant_id: merchantId,
      });
      setExcelPreview(res);
    } catch (err) {
      onNotify((err as Error).message);
    } finally {
      setExcelPreviewing(false);
    }
  };

  const handleExcelApply = async () => {
    if (!excelPreview || excelPreview.changes.length === 0) return;
    setExcelApplying(true);
    try {
      const res = await api.applyRapidExcelPricing({
        changes: excelPreview.changes.map((c) => ({
          product_id: c.product_id,
          next_base_price: c.next_base_price,
          next_sale_price: c.next_sale_price,
          next_is_available: c.next_is_available,
        })),
        file_name: excelFileName || 'Excel',
      });
      pushUndoBatch(`استيراد Excel (${res.updated_count} منتج)`, res.undo_items);
      setExcelPreview(null);
      setExcelPasteText('');
      onNotify(
        isAr
          ? `تم تحديث أسعار ${res.updated_count} منتج من Excel بنجاح`
          : `Applied ${res.updated_count} Excel price updates`
      );
      await loadProducts();
      onPricesChanged?.();
    } catch (err) {
      onNotify((err as Error).message);
    } finally {
      setExcelApplying(false);
    }
  };

  const handleDownloadExcel = () => {
    const url = api.getRapidPricingExportUrl({
      merchant_id: merchantId,
      category_id: categoryId,
      q: debouncedQuery,
      filter: filterKind,
    });
    const link = document.createElement('a');
    link.href = url;
    link.download = 'otlobha_prices_export.xlsx';
    document.body.appendChild(link);
    link.click();
    link.remove();
  };

  const visibleCategories = useMemo(() => {
    if (merchantId === 'all') return categories;
    return categories.filter((c) => !c.merchant_id || c.merchant_id === merchantId);
  }, [categories, merchantId]);

  const allOnPageSelected = items.length > 0 && items.every((it) => selectedIds.has(it.id));

  const toggleSelectAllOnPage = () => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (allOnPageSelected) {
        for (const it of items) next.delete(it.id);
      } else {
        for (const it of items) next.add(it.id);
      }
      return next;
    });
  };

  const toggleSelectOne = (id: string) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const latestUndo = undoStack[0] || null;

  return (
    <div className="space-y-4">
      {/* Header & Mode Switcher (Single-elevation, zero pill clutter) */}
      <div className="bg-white border border-slate-200 rounded-xl p-4 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h3 className="text-base font-bold text-slate-900">
              {isAr ? 'مركز التسعير السريع للمنتجات' : 'Rapid Product Pricing Center'}
            </h3>
            <p className="text-xs text-slate-500 mt-0.5">
              {isAr
                ? 'اكتب السعر واضغط Enter للحفظ الفوري والانتقال تلقائياً للمنتج التالي · أو نفّذ تعديلاً جماعياً أو عبر Excel'
                : 'Type price and press Enter to save immediately and advance to the next row'}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {latestUndo && (
              <button
                type="button"
                disabled={undoBusy}
                onClick={() => handleUndoItems(latestUndo.items, latestUndo.label, latestUndo.id)}
                className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-amber-300 bg-amber-50 hover:bg-amber-100 text-amber-900 text-xs font-semibold whitespace-nowrap shrink-0 cursor-pointer"
                title={latestUndo.label}
              >
                {undoBusy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <RotateCcw className="w-3.5 h-3.5" />}
                <span className="max-w-[220px] truncate">
                  {isAr ? `تراجع: ${latestUndo.label}` : `Undo: ${latestUndo.label}`}
                </span>
              </button>
            )}
            <button
              type="button"
              onClick={handleDownloadExcel}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 text-xs font-semibold whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Download className="w-3.5 h-3.5" />
              <span>{isAr ? 'تصدير Excel' : 'Export Excel'}</span>
            </button>
            <button
              type="button"
              onClick={() => void loadProducts()}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 text-xs font-semibold whitespace-nowrap shrink-0 cursor-pointer"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
              <span>{isAr ? 'تحديث' : 'Refresh'}</span>
            </button>
          </div>
        </div>

        {/* Mode Segmented Control */}
        <div className="flex flex-wrap items-center justify-between gap-3 pt-3 border-t border-slate-100">
          <div className="inline-flex flex-wrap items-center gap-1 p-1 bg-slate-100 rounded-lg">
            <button
              type="button"
              onClick={() => setMode('grid')}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-semibold whitespace-nowrap transition-colors cursor-pointer ${
                mode === 'grid' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <Table2 className="w-3.5 h-3.5" />
              <span>{isAr ? 'جدول التعديل السريع (Enter)' : 'Inline Price Grid'}</span>
            </button>
            <button
              type="button"
              onClick={() => {
                setMode('rapid');
                setTimeout(() => rapidSearchRef.current?.focus(), 40);
              }}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-semibold whitespace-nowrap transition-colors cursor-pointer ${
                mode === 'rapid' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <Barcode className="w-3.5 h-3.5" />
              <span>{isAr ? 'الإدخال الخاطف (بحث / باركود)' : 'Rapid Barcode Mode'}</span>
            </button>
            <button
              type="button"
              onClick={() => setMode('bulk')}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-semibold whitespace-nowrap transition-colors cursor-pointer ${
                mode === 'bulk' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <Percent className="w-3.5 h-3.5" />
              <span>{isAr ? 'التعديل الجماعي (% / مبلغ)' : 'Bulk Adjust'}</span>
            </button>
            <button
              type="button"
              onClick={() => setMode('excel')}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-semibold whitespace-nowrap transition-colors cursor-pointer ${
                mode === 'excel' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <FileSpreadsheet className="w-3.5 h-3.5" />
              <span>{isAr ? 'تحديث عبر Excel' : 'Excel Diff Sync'}</span>
            </button>
          </div>

          {/* Quiet Unboxed Summary Metadata */}
          <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500 tabular-nums">
            <span>
              {isAr ? 'المنتجات:' : 'Products:'}{' '}
              <strong className="text-slate-900 font-semibold">{summary.total_products.toLocaleString('en-US')}</strong>
            </span>
            <span aria-hidden="true">·</span>
            <span>
              {isAr ? 'عليها عرض:' : 'On sale:'}{' '}
              <strong className="text-emerald-700 font-semibold">{summary.on_sale_count.toLocaleString('en-US')}</strong>
            </span>
            <span aria-hidden="true">·</span>
            <span>
              {isAr ? 'سعر صفر:' : 'Zero price:'}{' '}
              <strong className="text-amber-700 font-semibold">{summary.zero_price_count.toLocaleString('en-US')}</strong>
            </span>
            {selectedIds.size > 0 && (
              <>
                <span aria-hidden="true">·</span>
                <span className="text-slate-900 font-semibold">
                  {isAr ? `محدد: ${selectedIds.size}` : `Selected: ${selectedIds.size}`}
                </span>
              </>
            )}
          </div>
        </div>

        {/* Shared Scope Filters (Merchant + Category + Search + Quick Status Filter) */}
        <div className="grid grid-cols-1 md:grid-cols-12 gap-2.5 pt-2">
          <div className="md:col-span-3">
            <select
              value={merchantId}
              onChange={(e) => {
                setMerchantId(e.target.value);
                setCategoryId('all');
                setPage(1);
                setBulkPreview(null);
              }}
              className="w-full px-3 py-2 text-xs bg-white border border-slate-200 rounded-lg focus:outline-none focus:border-slate-900"
            >
              <option value="all">{isAr ? 'كل المتاجر والصيدليات' : 'All Stores & Pharmacies'}</option>
              {merchants.map((m) => (
                <option key={m.id} value={m.id}>
                  {m.business_name_ar}
                </option>
              ))}
            </select>
          </div>

          <div className="md:col-span-3">
            <select
              value={categoryId}
              onChange={(e) => {
                setCategoryId(e.target.value);
                setPage(1);
                setBulkPreview(null);
              }}
              className="w-full px-3 py-2 text-xs bg-white border border-slate-200 rounded-lg focus:outline-none focus:border-slate-900"
            >
              <option value="all">{isAr ? 'كل الأقسام' : 'All Categories'}</option>
              {visibleCategories.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.full_path_ar || c.name_ar}
                </option>
              ))}
            </select>
          </div>

          <div className="md:col-span-4 relative">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute right-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder={isAr ? 'ابحث باسم المنتج، الكود، أو الباركود...' : 'Search by name, SKU, or barcode...'}
              className="w-full pr-8 pl-3 py-2 text-xs bg-white border border-slate-200 rounded-lg focus:outline-none focus:border-slate-900"
            />
          </div>

          <div className="md:col-span-2">
            <select
              value={filterKind}
              onChange={(e) => {
                setFilterKind(e.target.value as FilterKind);
                setPage(1);
                setBulkPreview(null);
              }}
              className="w-full px-3 py-2 text-xs bg-white border border-slate-200 rounded-lg focus:outline-none focus:border-slate-900"
            >
              <option value="all">{isAr ? 'عرض: الكل' : 'Filter: All'}</option>
              <option value="on_sale">{isAr ? 'عليها عرض فقط' : 'On Sale Only'}</option>
              <option value="zero_price">{isAr ? 'سعرها 0 ج.م' : 'Zero Price'}</option>
              <option value="unavailable">{isAr ? 'غير متاحة' : 'Unavailable'}</option>
            </select>
          </div>
        </div>
      </div>

      {/* ===================================================================== */}
      {/* MODE 1: INLINE EXCEL-STYLE PRICE GRID (Auto-Save on Enter)            */}
      {/* ===================================================================== */}
      {mode === 'grid' && (
        <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
          {selectedIds.size > 0 && (
            <div className="px-4 py-2.5 bg-slate-900 text-white flex flex-wrap items-center justify-between gap-2 text-xs">
              <span className="font-semibold tabular-nums">
                {isAr
                  ? `تم تحديد ${selectedIds.size} منتج — يمكنك تعديل أسعارهم جماعياً الآن`
                  : `${selectedIds.size} products selected`}
              </span>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setMode('bulk')}
                  className="px-3 py-1.5 rounded-md bg-white text-slate-900 font-semibold hover:bg-slate-100 cursor-pointer"
                >
                  {isAr ? 'تعديل جماعي للمحدد' : 'Bulk Edit Selected'}
                </button>
                <button
                  type="button"
                  onClick={() => setSelectedIds(new Set())}
                  className="px-2.5 py-1.5 rounded-md text-slate-300 hover:text-white cursor-pointer"
                >
                  {isAr ? 'إلغاء التحديد' : 'Clear'}
                </button>
              </div>
            </div>
          )}

          <div className="overflow-x-auto">
            <table className="w-full text-right border-collapse">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50 text-[11px] font-semibold text-slate-600">
                  <th className="py-2.5 px-3 w-9">
                    <input
                      type="checkbox"
                      checked={allOnPageSelected}
                      onChange={toggleSelectAllOnPage}
                      aria-label="تحديد الكل"
                    />
                  </th>
                  <th className="py-2.5 px-3">{isAr ? 'المنتج · المتجر · القسم' : 'Product · Store · Category'}</th>
                  <th className="py-2.5 px-3 w-40">{isAr ? 'السعر الأساسي (ج.م)' : 'Base Price'}</th>
                  <th className="py-2.5 px-3 w-40">{isAr ? 'سعر العرض (اختياري)' : 'Sale Price'}</th>
                  <th className="py-2.5 px-3 w-24 text-center">{isAr ? 'الخصم' : 'Discount'}</th>
                  <th className="py-2.5 px-3 w-24 text-center">{isAr ? 'التوفر' : 'Status'}</th>
                  <th className="py-2.5 px-3 w-36">{isAr ? 'حالة الحفظ' : 'Save State'}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 text-xs">
                {loading && items.length === 0 ? (
                  Array.from({ length: 8 }).map((_, i) => (
                    <tr key={i} className="h-[44px]">
                      <td colSpan={7} className="px-4 py-2">
                        <div className="h-5 bg-slate-100 rounded animate-pulse w-full" />
                      </td>
                    </tr>
                  ))
                ) : items.length === 0 ? (
                  <tr>
                    <td colSpan={7} className="py-12 text-center text-slate-500">
                      {isAr
                        ? 'لا توجد منتجات مطابقة للفلتر الحالي — جرّب تغيير المتجر أو مسح البحث.'
                        : 'No products match your current filter.'}
                    </td>
                  </tr>
                ) : (
                  items.map((row, rowIdx) => {
                    const draft = drafts[row.id] ?? {
                      base: String(row.base_price),
                      sale: row.sale_price !== null ? String(row.sale_price) : '',
                    };
                    const st = rowStatus[row.id] ?? { state: 'idle' as RowSaveState };
                    const numBase = Number(draft.base || 0);
                    const numSale = draft.sale.trim() === '' ? null : Number(draft.sale);
                    const liveDiscount =
                      numSale !== null && Number.isFinite(numBase) && numBase > 0 && numSale < numBase
                        ? Math.round(((numBase - numSale) / numBase) * 100)
                        : 0;
                    const isDirty =
                      Math.abs((Number.isFinite(numBase) ? numBase : row.base_price) - row.base_price) >= 0.005 ||
                      (draft.sale.trim() === '' ? null : numSale) !== row.sale_price;

                    return (
                      <tr
                        key={row.id}
                        className={`transition-colors ${
                          st.state === 'saved'
                            ? 'bg-emerald-50/50'
                            : st.state === 'error'
                            ? 'bg-rose-50/50'
                            : isDirty
                            ? 'bg-amber-50/40'
                            : 'hover:bg-slate-50/70'
                        }`}
                      >
                        <td className="py-1.5 px-3">
                          <input
                            type="checkbox"
                            checked={selectedIds.has(row.id)}
                            onChange={() => toggleSelectOne(row.id)}
                          />
                        </td>
                        <td className="py-1.5 px-3 max-w-[360px]">
                          <div className="font-semibold text-slate-900 truncate">{row.name_ar}</div>
                          <div className="text-[11px] text-slate-500 truncate flex items-center gap-1.5">
                            <span>{row.merchant_name || '—'}</span>
                            <span aria-hidden="true">·</span>
                            <span>{row.category_name || '—'}</span>
                            {(row.barcode || row.product_code) && (
                              <>
                                <span aria-hidden="true">·</span>
                                <span className="font-mono text-slate-400">{row.barcode || row.product_code}</span>
                              </>
                            )}
                          </div>
                        </td>
                        <td className="py-1.5 px-3">
                          <input
                            ref={(el) => {
                              baseInputRefs.current[row.id] = el;
                            }}
                            type="number"
                            step="0.25"
                            min="0"
                            value={draft.base}
                            onChange={(e) =>
                              setDrafts((prev) => ({
                                ...prev,
                                [row.id]: { ...draft, base: e.target.value },
                              }))
                            }
                            onFocus={(e) => e.currentTarget.select()}
                            onBlur={() => {
                              if (isDirty) void saveSingleRow(row);
                            }}
                            onKeyDown={(e) => {
                              if (e.key === 'Enter') {
                                e.preventDefault();
                                const nextIdx = e.shiftKey ? Math.max(0, rowIdx - 1) : rowIdx + 1;
                                void saveSingleRow(row, { nextIndex: nextIdx, col: 'base' });
                              } else if (e.key === 'Escape') {
                                setDrafts((prev) => ({
                                  ...prev,
                                  [row.id]: {
                                    base: String(row.base_price),
                                    sale: row.sale_price !== null ? String(row.sale_price) : '',
                                  },
                                }));
                                setRowStatus((prev) => ({ ...prev, [row.id]: { state: 'idle' } }));
                              } else if (e.key === 'ArrowDown' && e.altKey) {
                                e.preventDefault();
                                focusRowInput(rowIdx + 1, 'base');
                              } else if (e.key === 'ArrowUp' && e.altKey) {
                                e.preventDefault();
                                focusRowInput(rowIdx - 1, 'base');
                              }
                            }}
                            className="w-full px-2.5 py-1.5 text-sm font-mono tabular-nums font-bold text-slate-900 bg-white border border-slate-200 rounded-md focus:outline-none focus:border-slate-900 focus:ring-1 focus:ring-slate-900"
                            dir="ltr"
                          />
                        </td>
                        <td className="py-1.5 px-3">
                          <input
                            ref={(el) => {
                              saleInputRefs.current[row.id] = el;
                            }}
                            type="number"
                            step="0.25"
                            min="0"
                            placeholder="—"
                            value={draft.sale}
                            onChange={(e) =>
                              setDrafts((prev) => ({
                                ...prev,
                                [row.id]: { ...draft, sale: e.target.value },
                              }))
                            }
                            onFocus={(e) => e.currentTarget.select()}
                            onBlur={() => {
                              if (isDirty) void saveSingleRow(row);
                            }}
                            onKeyDown={(e) => {
                              if (e.key === 'Enter') {
                                e.preventDefault();
                                const nextIdx = e.shiftKey ? Math.max(0, rowIdx - 1) : rowIdx + 1;
                                void saveSingleRow(row, { nextIndex: nextIdx, col: 'sale' });
                              } else if (e.key === 'Escape') {
                                setDrafts((prev) => ({
                                  ...prev,
                                  [row.id]: {
                                    base: String(row.base_price),
                                    sale: row.sale_price !== null ? String(row.sale_price) : '',
                                  },
                                }));
                                setRowStatus((prev) => ({ ...prev, [row.id]: { state: 'idle' } }));
                              }
                            }}
                            className="w-full px-2.5 py-1.5 text-sm font-mono tabular-nums text-emerald-800 bg-white border border-slate-200 rounded-md focus:outline-none focus:border-emerald-700 focus:ring-1 focus:ring-emerald-700"
                            dir="ltr"
                          />
                        </td>
                        <td className="py-1.5 px-3 text-center font-mono tabular-nums">
                          {liveDiscount > 0 ? (
                            <span className="text-emerald-700 font-bold">-{liveDiscount}%</span>
                          ) : (
                            <span className="text-slate-300">—</span>
                          )}
                        </td>
                        <td className="py-1.5 px-3 text-center">
                          <button
                            type="button"
                            onClick={() => void saveSingleRow(row, { overrideAvailable: !row.is_available })}
                            className={`px-2 py-1 rounded text-[11px] font-semibold cursor-pointer transition-colors ${
                              row.is_available
                                ? 'text-emerald-700 hover:bg-emerald-50'
                                : 'text-rose-700 hover:bg-rose-50'
                            }`}
                          >
                            {row.is_available ? (isAr ? 'متاح' : 'Active') : isAr ? 'متوقف' : 'Hidden'}
                          </button>
                        </td>
                        <td className="py-1.5 px-3 text-[11px]">
                          {st.state === 'saving' && (
                            <span className="inline-flex items-center gap-1 text-slate-600">
                              <Loader2 className="w-3 h-3 animate-spin" />
                              <span>{isAr ? 'جاري الحفظ...' : 'Saving...'}</span>
                            </span>
                          )}
                          {st.state === 'saved' && (
                            <span className="inline-flex items-center gap-1 text-emerald-700 font-semibold">
                              <Check className="w-3.5 h-3.5" />
                              <span>{isAr ? 'تم الحفظ' : 'Saved'}</span>
                            </span>
                          )}
                          {st.state === 'error' && (
                            <span className="inline-flex items-center gap-1 text-rose-700 font-semibold" title={st.error}>
                              <AlertCircle className="w-3.5 h-3.5 shrink-0" />
                              <span className="truncate max-w-[110px]">{st.error || 'خطأ'}</span>
                            </span>
                          )}
                          {st.state === 'idle' && isDirty && (
                            <button
                              type="button"
                              onClick={() => void saveSingleRow(row)}
                              className="text-amber-700 hover:text-amber-900 font-semibold underline cursor-pointer"
                            >
                              {isAr ? 'اضغط Enter للحفظ' : 'Press Enter'}
                            </button>
                          )}
                          {st.state === 'idle' && !isDirty && (
                            <span className="text-slate-400">{isAr ? 'متزامن' : 'Synced'}</span>
                          )}
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>

          {/* Pagination Footer */}
          <div className="px-4 py-3 border-t border-slate-100 flex flex-wrap items-center justify-between gap-2 text-xs text-slate-600">
            <span className="tabular-nums">
              {isAr
                ? `عرض ${items.length} من إجمالي ${totalCount.toLocaleString('en-US')} منتج · صفحة ${page} من ${totalPages}`
                : `Showing ${items.length} of ${totalCount} · Page ${page}/${totalPages}`}
            </span>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                disabled={page <= 1}
                onClick={() => setPage((p) => Math.max(1, p - 1))}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-md border border-slate-200 disabled:opacity-40 hover:bg-slate-50 cursor-pointer"
              >
                <ChevronRight className="w-3.5 h-3.5" />
                <span>{isAr ? 'السابق' : 'Prev'}</span>
              </button>
              <button
                type="button"
                disabled={page >= totalPages}
                onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-md border border-slate-200 disabled:opacity-40 hover:bg-slate-50 cursor-pointer"
              >
                <span>{isAr ? 'التالي' : 'Next'}</span>
                <ChevronLeft className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ===================================================================== */}
      {/* MODE 2: RAPID BARCODE / SEARCH ENTRY (1-Second Loop)                  */}
      {/* ===================================================================== */}
      {mode === 'rapid' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
          <div className="lg:col-span-7 bg-white border border-slate-200 rounded-xl p-5 space-y-4">
            <div>
              <h4 className="text-sm font-bold text-slate-900">
                {isAr ? 'إدخال خاطف بالبحث أو قارئ الباركود' : 'Rapid Search / Barcode Entry'}
              </h4>
              <p className="text-xs text-slate-500 mt-0.5">
                {isAr
                  ? 'امسح الباركود أو اكتب أول حروف المنتج ← اضغط Enter للانتقال للسعر ← اكتب السعر واضغط Enter للحفظ الفوري.'
                  : 'Scan barcode or type name -> press Enter -> type price -> press Enter to save.'}
              </p>
            </div>

            <div className="relative">
              <Barcode className="w-4 h-4 text-slate-400 absolute right-3.5 top-1/2 -translate-y-1/2" />
              <input
                ref={rapidSearchRef}
                type="text"
                value={rapidQuery}
                onChange={(e) => setRapidQuery(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && rapidSelected) {
                    e.preventDefault();
                    rapidPriceRef.current?.focus();
                    rapidPriceRef.current?.select();
                  }
                }}
                placeholder={isAr ? 'مرّر الباركود أو اكتب اسم المنتج هنا...' : 'Scan barcode or type product name...'}
                className="w-full pr-10 pl-4 py-3 text-sm bg-slate-50 border border-slate-300 rounded-lg focus:outline-none focus:bg-white focus:border-slate-900"
              />
              {rapidLoading && (
                <Loader2 className="w-4 h-4 text-slate-500 animate-spin absolute left-3.5 top-1/2 -translate-y-1/2" />
              )}
            </div>

            {rapidMatches.length > 1 && (
              <div className="border border-slate-200 rounded-lg divide-y divide-slate-100 max-h-44 overflow-y-auto">
                {rapidMatches.map((m) => {
                  const active = rapidSelected?.id === m.id;
                  return (
                    <button
                      key={m.id}
                      type="button"
                      onClick={() => {
                        setRapidSelected(m);
                        setRapidBaseInput(String(m.base_price));
                        setRapidSaleInput(m.sale_price !== null ? String(m.sale_price) : '');
                        setTimeout(() => {
                          rapidPriceRef.current?.focus();
                          rapidPriceRef.current?.select();
                        }, 20);
                      }}
                      className={`w-full px-3 py-2 text-right flex items-center justify-between gap-2 text-xs cursor-pointer ${
                        active ? 'bg-slate-900 text-white' : 'hover:bg-slate-50 text-slate-800'
                      }`}
                    >
                      <span className="truncate font-semibold">
                        {m.name_ar} · <span className={active ? 'text-slate-300' : 'text-slate-500'}>{m.merchant_name}</span>
                      </span>
                      <span className="font-mono tabular-nums font-bold shrink-0">{m.base_price} ج.م</span>
                    </button>
                  );
                })}
              </div>
            )}

            {rapidSelected ? (
              <div className="pt-3 border-t border-slate-200 space-y-3">
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <div className="text-sm font-bold text-slate-900">{rapidSelected.name_ar}</div>
                    <div className="text-xs text-slate-500 mt-0.5">
                      {rapidSelected.merchant_name} · {rapidSelected.category_name}
                      {rapidSelected.barcode || rapidSelected.product_code
                        ? ` · ${rapidSelected.barcode || rapidSelected.product_code}`
                        : ''}
                    </div>
                  </div>
                  <div className="text-left font-mono tabular-nums">
                    <div className="text-[11px] text-slate-500">{isAr ? 'السعر الحالي' : 'Current'}</div>
                    <div className="text-base font-bold text-slate-900">{rapidSelected.base_price} ج.م</div>
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1">
                      {isAr ? 'السعر الأساسي الجديد (Enter للحفظ)' : 'New Base Price (Enter to save)'}
                    </label>
                    <input
                      ref={rapidPriceRef}
                      type="number"
                      step="0.25"
                      min="0"
                      value={rapidBaseInput}
                      onChange={(e) => setRapidBaseInput(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') {
                          e.preventDefault();
                          void handleRapidSave();
                        }
                      }}
                      className="w-full px-3 py-2.5 text-lg font-mono tabular-nums font-bold border-2 border-slate-900 rounded-lg focus:outline-none"
                      dir="ltr"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1">
                      {isAr ? 'سعر العرض (اختياري)' : 'Sale Price (optional)'}
                    </label>
                    <input
                      type="number"
                      step="0.25"
                      min="0"
                      placeholder="—"
                      value={rapidSaleInput}
                      onChange={(e) => setRapidSaleInput(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') {
                          e.preventDefault();
                          void handleRapidSave();
                        }
                      }}
                      className="w-full px-3 py-2.5 text-lg font-mono tabular-nums text-emerald-800 border border-slate-300 rounded-lg focus:outline-none focus:border-emerald-700"
                      dir="ltr"
                    />
                  </div>
                </div>

                <button
                  type="button"
                  disabled={rapidSaving}
                  onClick={() => void handleRapidSave()}
                  className="w-full py-2.5 rounded-lg bg-slate-900 hover:bg-slate-800 text-white text-sm font-bold inline-flex items-center justify-center gap-2 cursor-pointer"
                >
                  {rapidSaving ? <Loader2 className="w-4 h-4 animate-spin" /> : <Zap className="w-4 h-4" />}
                  <span>{isAr ? 'حفظ السعر والانتقال للمنتج التالي (Enter)' : 'Save & Next (Enter)'}</span>
                </button>
              </div>
            ) : (
              <div className="py-10 text-center text-xs text-slate-400 border-t border-slate-100">
                {rapidQuery.trim()
                  ? isAr
                    ? 'لم يتم العثور على منتج بهذا الاسم أو الباركود'
                    : 'No matching product found'
                  : isAr
                  ? 'ابدأ بكتابة اسم المنتج أو مسح الباركود في الخانة أعلاه'
                  : 'Start typing a product name or scan a barcode above'}
              </div>
            )}
          </div>

          {/* Session Rapid Log with 1-Click Undo per Item */}
          <div className="lg:col-span-5 bg-white border border-slate-200 rounded-xl p-5 space-y-3">
            <div className="flex items-center justify-between">
              <h4 className="text-sm font-bold text-slate-900">
                {isAr ? `سجل التعديلات السريعة (${rapidHistory.length})` : `Recent Updates (${rapidHistory.length})`}
              </h4>
            </div>
            {rapidHistory.length === 0 ? (
              <p className="text-xs text-slate-400 py-8 text-center">
                {isAr ? 'ستظهر هنا كل الأسعار التي تعدلها فوراً مع إمكانية التراجع عن أي سطر.' : 'Saved updates will appear here.'}
              </p>
            ) : (
              <div className="divide-y divide-slate-100 max-h-[380px] overflow-y-auto">
                {rapidHistory.map((h, i) => {
                  const diff = Number((h.next_base_price - h.prev_base_price).toFixed(2));
                  return (
                    <div key={`${h.product_id}_${i}`} className="py-2.5 flex items-center justify-between gap-2 text-xs">
                      <div className="min-w-0">
                        <div className="font-semibold text-slate-900 truncate">{h.name_ar}</div>
                        <div className="font-mono tabular-nums text-[11px] text-slate-500 flex items-center gap-1.5">
                          <span>{h.prev_base_price}</span>
                          <span>←</span>
                          <strong className="text-slate-900">{h.next_base_price} ج.م</strong>
                          {diff !== 0 && (
                            <span className={diff > 0 ? 'text-amber-700 font-semibold' : 'text-emerald-700 font-semibold'}>
                              {diff > 0 ? `↑ +${diff}` : `↓ ${diff}`}
                            </span>
                          )}
                        </div>
                      </div>
                      <button
                        type="button"
                        disabled={undoBusy}
                        onClick={() => void handleUndoItems([h], `تراجع عن «${h.name_ar}»`)}
                        className="px-2 py-1 rounded border border-slate-200 hover:bg-slate-50 text-slate-600 text-[11px] font-semibold shrink-0 cursor-pointer"
                      >
                        {isAr ? 'تراجع' : 'Undo'}
                      </button>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      )}

      {/* ===================================================================== */}
      {/* MODE 3: BULK PRICE ENGINE (% / Fixed + Rounding + Preview + Undo)     */}
      {/* ===================================================================== */}
      {mode === 'bulk' && (
        <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 pb-3">
            <div>
              <h4 className="text-sm font-bold text-slate-900">
                {isAr ? 'محرك التعديل الجماعي للأسعار' : 'Bulk Price Adjustment Engine'}
              </h4>
              <p className="text-xs text-slate-500 mt-0.5">
                {selectedIds.size > 0
                  ? isAr
                    ? `النطاق الحالي: ${selectedIds.size} منتج محدد من الجدول`
                    : `Scope: ${selectedIds.size} selected products`
                  : isAr
                  ? `النطاق الحالي: جميع المنتجات المطابقة للفلتر أعلاه (${totalCount.toLocaleString('en-US')} منتج)`
                  : `Scope: all ${totalCount} filtered products`}
              </p>
            </div>
            {selectedIds.size > 0 && (
              <button
                type="button"
                onClick={() => {
                  setSelectedIds(new Set());
                  setBulkPreview(null);
                }}
                className="text-xs text-slate-600 hover:text-slate-900 underline cursor-pointer"
              >
                {isAr ? 'التطبيق على كامل الفلتر بدلاً من المحدد' : 'Use full filter scope'}
              </button>
            )}
          </div>

          <div className="grid grid-cols-1 md:grid-cols-12 gap-3">
            <div className="md:col-span-4">
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                {isAr ? 'نوع العملية' : 'Operation'}
              </label>
              <select
                value={bulkMode}
                onChange={(e) => {
                  setBulkMode(e.target.value as BulkMode);
                  setBulkPreview(null);
                }}
                className="w-full px-3 py-2 text-xs bg-white border border-slate-200 rounded-lg"
              >
                <option value="percent_increase">{isAr ? 'زيادة بنسبة مئوية (+%)' : 'Increase by %'}</option>
                <option value="percent_decrease">{isAr ? 'تخفيض بنسبة مئوية (-%)' : 'Decrease by %'}</option>
                <option value="fixed_increase">{isAr ? 'زيادة بمبلغ ثابت (+ ج.م)' : 'Increase by Fixed EGP'}</option>
                <option value="fixed_decrease">{isAr ? 'تخفيض بمبلغ ثابت (- ج.م)' : 'Decrease by Fixed EGP'}</option>
                <option value="set_sale_percent">{isAr ? 'تطبيق عرض خصم بنسبة (%)' : 'Set Promotional Sale %'}</option>
                <option value="clear_sale">{isAr ? 'إزالة جميع أسعار العروض' : 'Clear All Sale Prices'}</option>
              </select>
            </div>

            {bulkMode !== 'clear_sale' && (
              <div className="md:col-span-2">
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  {bulkMode.includes('percent') || bulkMode === 'set_sale_percent'
                    ? isAr
                      ? 'النسبة (%)'
                      : 'Percent (%)'
                    : isAr
                    ? 'المبلغ (ج.م)'
                    : 'Amount (EGP)'}
                </label>
                <input
                  type="number"
                  step="0.5"
                  min="0.1"
                  value={bulkValue}
                  onChange={(e) => {
                    setBulkValue(e.target.value);
                    setBulkPreview(null);
                  }}
                  className="w-full px-3 py-2 text-sm font-mono tabular-nums font-bold border border-slate-200 rounded-lg"
                  dir="ltr"
                />
              </div>
            )}

            <div className="md:col-span-3">
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                {isAr ? 'التقريب التلقائي' : 'Auto Rounding'}
              </label>
              <select
                value={bulkRounding}
                onChange={(e) => {
                  setBulkRounding(e.target.value as RoundingStep);
                  setBulkPreview(null);
                }}
                className="w-full px-3 py-2 text-xs bg-white border border-slate-200 rounded-lg"
              >
                <option value="none">{isAr ? 'بدون تقريب (قروش دقيقة)' : 'Exact (No rounding)'}</option>
                <option value="0.5">{isAr ? 'لأقرب 0.50 ج.م' : 'Nearest 0.50 EGP'}</option>
                <option value="1">{isAr ? 'لأقرب 1 ج.م صحيح' : 'Nearest 1 EGP'}</option>
                <option value="5">{isAr ? 'لأقرب 5 ج.م' : 'Nearest 5 EGP'}</option>
              </select>
            </div>

            <div className="md:col-span-3 flex items-end">
              <button
                type="button"
                disabled={bulkPreviewing}
                onClick={() => void handleBulkPreview()}
                className="w-full py-2 px-4 rounded-lg bg-slate-900 hover:bg-slate-800 text-white text-xs font-bold inline-flex items-center justify-center gap-1.5 cursor-pointer"
              >
                {bulkPreviewing ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Layers className="w-3.5 h-3.5" />}
                <span>{isAr ? 'معاينة قبل التطبيق' : 'Preview Changes'}</span>
              </button>
            </div>
          </div>

          {bulkPreview && (
            <div className="pt-4 border-t border-slate-200 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex flex-wrap items-center gap-3 text-xs tabular-nums">
                  <span>
                    {isAr ? 'المطابق للفلتر:' : 'Matched:'} <strong>{bulkPreview.total_matched}</strong>
                  </span>
                  <span aria-hidden="true">·</span>
                  <span>
                    {isAr ? 'سيتغير سعره:' : 'Will change:'}{' '}
                    <strong className="text-emerald-700">{bulkPreview.changed_count}</strong>
                  </span>
                  <span aria-hidden="true">·</span>
                  <span>
                    {isAr ? 'متوسط التغيير:' : 'Avg change:'}{' '}
                    <strong className={bulkPreview.avg_diff_pct >= 0 ? 'text-amber-700' : 'text-emerald-700'}>
                      {bulkPreview.avg_diff_pct > 0 ? `+${bulkPreview.avg_diff_pct}%` : `${bulkPreview.avg_diff_pct}%`}
                    </strong>
                  </span>
                </div>

                <div className="flex items-center gap-2">
                  <input
                    type="text"
                    value={bulkReason}
                    onChange={(e) => setBulkReason(e.target.value)}
                    placeholder={isAr ? 'سبب التعديل (اختياري للتدقيق)...' : 'Reason (optional)...'}
                    className="px-3 py-1.5 text-xs border border-slate-200 rounded-lg w-52"
                  />
                  <button
                    type="button"
                    disabled={bulkApplying || bulkPreview.changed_count === 0}
                    onClick={() => void handleBulkApply()}
                    className="px-4 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-700 disabled:opacity-40 text-white text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
                  >
                    {bulkApplying ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Check className="w-3.5 h-3.5" />}
                    <span>
                      {isAr ? `تأكيد وتطبيق على ${bulkPreview.changed_count} منتج` : `Apply to ${bulkPreview.changed_count}`}
                    </span>
                  </button>
                </div>
              </div>

              {bulkPreview.sample.length > 0 && (
                <div className="overflow-x-auto border border-slate-200 rounded-lg">
                  <table className="w-full text-right text-xs border-collapse">
                    <thead>
                      <tr className="bg-slate-50 border-b border-slate-200 text-[11px] text-slate-600">
                        <th className="py-2 px-3">{isAr ? 'المنتج · المتجر' : 'Product'}</th>
                        <th className="py-2 px-3">{isAr ? 'الأساسي القديم' : 'Old Base'}</th>
                        <th className="py-2 px-3">{isAr ? 'الأساسي الجديد' : 'New Base'}</th>
                        <th className="py-2 px-3">{isAr ? 'سعر العرض الجديد' : 'New Sale'}</th>
                        <th className="py-2 px-3">{isAr ? 'الفرق' : 'Diff'}</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 tabular-nums font-mono">
                      {bulkPreview.sample.map((s) => (
                        <tr key={s.id}>
                          <td className="py-2 px-3 font-sans">
                            <span className="font-semibold text-slate-900">{s.name_ar}</span>
                            <span className="text-slate-400"> · {s.merchant_name}</span>
                          </td>
                          <td className="py-2 px-3 text-slate-500">{s.prev_base_price} ج.م</td>
                          <td className="py-2 px-3 font-bold text-slate-900">{s.next_base_price} ج.م</td>
                          <td className="py-2 px-3 text-emerald-700">
                            {s.next_sale_price !== null ? `${s.next_sale_price} ج.م` : '—'}
                          </td>
                          <td className="py-2 px-3">
                            <span
                              className={`inline-flex items-center gap-0.5 font-semibold ${
                                s.diff_amount > 0 ? 'text-amber-700' : 'text-emerald-700'
                              }`}
                            >
                              {s.diff_amount > 0 ? <ArrowUp className="w-3 h-3" /> : <ArrowDown className="w-3 h-3" />}
                              {s.diff_amount > 0 ? `+${s.diff_amount}` : s.diff_amount} ({s.diff_pct}%)
                            </span>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {/* ===================================================================== */}
      {/* MODE 4: EXCEL EXPORT & DIFF RE-IMPORT                                 */}
      {/* ===================================================================== */}
      {mode === 'excel' && (
        <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-5">
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
            {/* Step 1: Export + Upload .xlsx */}
            <div className="space-y-3">
              <h4 className="text-sm font-bold text-slate-900">
                {isAr ? '01. تنزيل شيت الأسعار ثم رفع الملف المعدّل' : '01. Export & Re-Import Excel Sheet'}
              </h4>
              <p className="text-xs text-slate-500 leading-relaxed">
                {isAr
                  ? 'نزّل قائمة الأسعار الحالية (حسب المتجر أو القسم المختار)، عدّل الأسعار على Excel، ثم ارفع الملف وسنستخرج لك المنتجات التي تغيّر سعرها فقط لتأكيدها بضغطة واحدة.'
                  : 'Download current prices as Excel, edit locally, then upload to preview only changed rows.'}
              </p>
              <div className="flex flex-wrap items-center gap-2.5 pt-1">
                <button
                  type="button"
                  onClick={handleDownloadExcel}
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-slate-900 text-xs font-bold cursor-pointer"
                >
                  <Download className="w-4 h-4" />
                  <span>{isAr ? 'تنزيل شيت الأسعار (.xlsx)' : 'Download .xlsx'}</span>
                </button>

                <label className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-slate-900 hover:bg-slate-800 text-white text-xs font-bold cursor-pointer">
                  {excelPreviewing ? <Loader2 className="w-4 h-4 animate-spin" /> : <Upload className="w-4 h-4" />}
                  <span>{isAr ? 'رفع ملف Excel المعدّل' : 'Upload Updated Excel'}</span>
                  <input
                    type="file"
                    accept=".xlsx,.xls,.csv"
                    onChange={(e) => void handleExcelFileChange(e)}
                    className="hidden"
                  />
                </label>
              </div>
              {excelFileName && (
                <div className="text-xs text-slate-500">
                  {isAr ? 'آخر ملف:' : 'File:'} <strong className="text-slate-800">{excelFileName}</strong>
                </div>
              )}
            </div>

            {/* Step 2: Quick Copy/Paste from Excel / Sheets */}
            <div className="space-y-2.5">
              <h4 className="text-sm font-bold text-slate-900">
                {isAr ? '02. أو الصق مباشرة من Excel / Google Sheets' : '02. Or Paste Rows Directly'}
              </h4>
              <textarea
                rows={4}
                value={excelPasteText}
                onChange={(e) => setExcelPasteText(e.target.value)}
                placeholder={
                  isAr
                    ? 'انسخ الأعمدة من Excel والصقها هنا (مثال: كود أو اسم المنتج [Tab] السعر الجديد [Tab] سعر العرض الاختياري)'
                    : 'Paste tab or comma separated rows: Code/Name, BasePrice, SalePrice'
                }
                className="w-full p-2.5 text-xs font-mono border border-slate-200 rounded-lg focus:outline-none focus:border-slate-900"
              />
              <button
                type="button"
                disabled={excelPreviewing || !excelPasteText.trim()}
                onClick={() => void handleExcelPastePreview()}
                className="px-4 py-2 rounded-lg bg-slate-900 hover:bg-slate-800 disabled:opacity-40 text-white text-xs font-bold cursor-pointer"
              >
                {isAr ? 'فحص ومعاينة الفروقات' : 'Analyze Diff'}
              </button>
            </div>
          </div>

          {excelPreview && (
            <div className="pt-4 border-t border-slate-200 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex flex-wrap items-center gap-3 text-xs tabular-nums">
                  <span>
                    {isAr ? 'إجمالي الصفوف:' : 'Total rows:'} <strong>{excelPreview.total_rows}</strong>
                  </span>
                  <span aria-hidden="true">·</span>
                  <span>
                    {isAr ? 'تغيّر سعرها:' : 'Changed:'}{' '}
                    <strong className="text-emerald-700">{excelPreview.changed_count}</strong>
                  </span>
                  <span aria-hidden="true">·</span>
                  <span>
                    {isAr ? 'بدون تغيير:' : 'Unchanged:'} <strong>{excelPreview.unchanged_count}</strong>
                  </span>
                  {excelPreview.not_found_count > 0 && (
                    <>
                      <span aria-hidden="true">·</span>
                      <span className="text-amber-700 font-semibold">
                        {isAr ? `غير مطابقة: ${excelPreview.not_found_count}` : `Not found: ${excelPreview.not_found_count}`}
                      </span>
                    </>
                  )}
                  {excelPreview.invalid_count > 0 && (
                    <>
                      <span aria-hidden="true">·</span>
                      <span className="text-rose-700 font-semibold">
                        {isAr ? `قيم غير صالحة: ${excelPreview.invalid_count}` : `Invalid: ${excelPreview.invalid_count}`}
                      </span>
                    </>
                  )}
                </div>

                <button
                  type="button"
                  disabled={excelApplying || excelPreview.changed_count === 0}
                  onClick={() => void handleExcelApply()}
                  className="px-4 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-700 disabled:opacity-40 text-white text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
                >
                  {excelApplying ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Check className="w-3.5 h-3.5" />}
                  <span>
                    {isAr
                      ? `اعتماد تحديث ${excelPreview.changed_count} منتج`
                      : `Apply ${excelPreview.changed_count} Changes`}
                  </span>
                </button>
              </div>

              {excelPreview.changes.length > 0 ? (
                <div className="overflow-x-auto border border-slate-200 rounded-lg max-h-[380px] overflow-y-auto">
                  <table className="w-full text-right text-xs border-collapse">
                    <thead className="sticky top-0 bg-slate-50 border-b border-slate-200 text-[11px] text-slate-600">
                      <tr>
                        <th className="py-2 px-3">{isAr ? 'المنتج · المتجر' : 'Product'}</th>
                        <th className="py-2 px-3">{isAr ? 'السعر القديم' : 'Old Price'}</th>
                        <th className="py-2 px-3">{isAr ? 'السعر الجديد' : 'New Price'}</th>
                        <th className="py-2 px-3">{isAr ? 'سعر العرض الجديد' : 'New Sale'}</th>
                        <th className="py-2 px-3">{isAr ? 'الفرق' : 'Diff'}</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 font-mono tabular-nums">
                      {excelPreview.changes.map((c) => (
                        <tr key={c.product_id}>
                          <td className="py-2 px-3 font-sans">
                            <span className="font-semibold text-slate-900">{c.name_ar}</span>
                            <span className="text-slate-400"> · {c.merchant_name}</span>
                          </td>
                          <td className="py-2 px-3 text-slate-500">{c.prev_base_price} ج.م</td>
                          <td className="py-2 px-3 font-bold text-slate-900">{c.next_base_price} ج.م</td>
                          <td className="py-2 px-3 text-emerald-700">
                            {c.next_sale_price !== null ? `${c.next_sale_price} ج.م` : '—'}
                          </td>
                          <td className="py-2 px-3">
                            <span
                              className={`inline-flex items-center gap-0.5 font-semibold ${
                                c.diff_amount > 0 ? 'text-amber-700' : 'text-emerald-700'
                              }`}
                            >
                              {c.diff_amount > 0 ? <ArrowUp className="w-3 h-3" /> : <ArrowDown className="w-3 h-3" />}
                              {c.diff_amount > 0 ? `+${c.diff_amount}` : c.diff_amount} ({c.diff_pct}%)
                            </span>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              ) : (
                <div className="py-6 text-center text-xs text-slate-500">
                  {isAr ? 'جميع الأسعار في الملف مطابقة للأسعار الحالية — لا توجد فروقات للتحديث.' : 'No price differences found.'}
                </div>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
};
