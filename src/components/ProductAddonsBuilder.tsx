import React, { useState } from 'react';
import { Plus, Trash2, UtensilsCrossed } from 'lucide-react';
import type { ProductAddonOption } from '../shared/types.ts';
import {
  normalizeAddonLabelKey,
  RESTAURANT_ADDON_PRESETS,
  sanitizeAddonPrice,
} from '../shared/productAddons.ts';

interface Props {
  addons: ProductAddonOption[];
  onChange: (next: ProductAddonOption[]) => void;
  isRestaurant?: boolean;
  title?: string;
}

export const ProductAddonsBuilder: React.FC<Props> = ({
  addons,
  onChange,
  isRestaurant = false,
  title,
}) => {
  const [draftLabel, setDraftLabel] = useState('');
  const [draftPrice, setDraftPrice] = useState('0');

  const addOption = (rawLabel: string, rawPrice: unknown) => {
    const label = rawLabel.replace(/\s+/g, ' ').trim().slice(0, 80);
    if (!label) return;
    const price = sanitizeAddonPrice(rawPrice);
    const key = normalizeAddonLabelKey(label);
    const existingIdx = addons.findIndex(
      (a) => normalizeAddonLabelKey(a.label) === key
    );
    if (existingIdx >= 0) {
      const updated = [...addons];
      updated[existingIdx] = { label, price };
      onChange(updated);
      return;
    }
    if (addons.length >= 40) return;
    onChange([...addons, { label, price }]);
  };

  const handleAddDraft = () => {
    if (!draftLabel.trim()) return;
    addOption(draftLabel, draftPrice);
    setDraftLabel('');
    setDraftPrice('0');
  };

  const handleUpdateRow = (
    idx: number,
    patch: Partial<ProductAddonOption>
  ) => {
    onChange(
      addons.map((item, i) =>
        i === idx
          ? {
              label:
                patch.label !== undefined
                  ? patch.label.slice(0, 80)
                  : item.label,
              price:
                patch.price !== undefined
                  ? sanitizeAddonPrice(patch.price)
                  : item.price,
            }
          : item
      )
    );
  };

  const handleRemoveRow = (idx: number) => {
    onChange(addons.filter((_, i) => i !== idx));
  };

  const addedKeys = new Set(addons.map((a) => normalizeAddonLabelKey(a.label)));

  return (
    <div
      dir="rtl"
      className={`rounded-2xl border p-3.5 space-y-3 ${
        isRestaurant
          ? 'border-orange-200 bg-orange-50/45'
          : 'border-slate-200 bg-slate-50/80'
      }`}
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2 min-w-0">
          <div
            className={`w-7 h-7 rounded-lg flex items-center justify-center shrink-0 ${
              isRestaurant
                ? 'bg-[#A92224]/10 text-[#A92224]'
                : 'bg-slate-200 text-slate-700'
            }`}
          >
            <UtensilsCrossed className="w-3.5 h-3.5" />
          </div>
          <div className="min-w-0">
            <div className="text-xs font-black text-slate-900 flex items-center gap-1.5 flex-wrap">
              <span>{title || 'إضافات وخيارات المنتج (بسعر أو مجانًا)'}</span>
              {isRestaurant && (
                <span className="px-2 py-0.5 rounded-md bg-orange-100 text-orange-900 text-[10px] font-extrabold">
                  مخصص للمطاعم والكافيهات
                </span>
              )}
            </div>
            <p className="text-[11px] text-slate-500">
              ضع السعر <strong>0</strong> للإضافات أو الاستبعادات المجانية (مثل: إضافة شطة، بدون مخلل، بدون خس)، أو حدد سعر الإضافة (مثل: إضافة كاتشب +5 ج.م).
            </p>
          </div>
        </div>
        <span className="text-[11px] font-bold text-slate-500 tabular-nums shrink-0">
          {addons.length} خيارات
        </span>
      </div>

      {/* Quick restaurant presets */}
      <div className="flex flex-wrap items-center gap-1.5">
        <span className="text-[10.5px] font-extrabold text-slate-600 ml-1">
          إضافات جاهزة:
        </span>
        {RESTAURANT_ADDON_PRESETS.map((preset) => {
          const exists = addedKeys.has(normalizeAddonLabelKey(preset.label));
          return (
            <button
              key={preset.label}
              type="button"
              disabled={exists}
              onClick={() => addOption(preset.label, preset.price)}
              className={`px-2 py-1 rounded-lg text-[11px] font-bold border transition cursor-pointer tabular-nums ${
                exists
                  ? 'bg-emerald-50 border-emerald-200 text-emerald-700 cursor-default'
                  : 'bg-white border-slate-200 text-slate-700 hover:border-[#A92224] hover:text-[#A92224]'
              }`}
            >
              {exists ? '✓ ' : '+ '}
              {preset.label}{' '}
              <span className="text-[10px] opacity-80">
                ({preset.price > 0 ? `+${preset.price} ج.م` : 'مجانًا'})
              </span>
            </button>
          );
        })}
      </div>

      {/* Add new custom row */}
      <div className="flex flex-wrap sm:flex-nowrap items-center gap-2">
        <input
          type="text"
          value={draftLabel}
          onChange={(e) => setDraftLabel(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              e.preventDefault();
              handleAddDraft();
            }
          }}
          placeholder="اسم الإضافة أو الطلب (مثال: إضافة كاتشب / بدون بصل)"
          className="flex-1 min-w-[170px] px-3 py-2 bg-white border border-slate-200 rounded-xl text-xs font-semibold focus:outline-none focus:border-[#A92224]"
        />
        <div className="flex items-center gap-1.5 shrink-0">
          <input
            type="number"
            min={0}
            step="0.5"
            value={draftPrice}
            onChange={(e) => setDraftPrice(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault();
                handleAddDraft();
              }
            }}
            aria-label="سعر الإضافة"
            className="w-24 px-2.5 py-2 bg-white border border-slate-200 rounded-xl text-xs font-bold tabular-nums focus:outline-none focus:border-[#A92224]"
          />
          <span className="text-[11px] font-bold text-slate-500">ج.م</span>
        </div>
        <button
          type="button"
          onClick={handleAddDraft}
          disabled={!draftLabel.trim()}
          className="inline-flex items-center gap-1 px-3 py-2 rounded-xl bg-[#A92224] hover:bg-[#86191B] disabled:opacity-50 text-white text-xs font-extrabold cursor-pointer shrink-0 transition"
        >
          <Plus className="w-3.5 h-3.5" />
          <span>إضافة</span>
        </button>
      </div>

      {/* Current options list */}
      {addons.length > 0 && (
        <div className="space-y-1.5 pt-1">
          {addons.map((item, idx) => {
            const isFree = Number(item.price || 0) <= 0;
            return (
              <div
                key={`${idx}_${item.label}`}
                className="flex flex-wrap sm:flex-nowrap items-center gap-2 bg-white border border-slate-200 rounded-xl p-2"
              >
                <input
                  type="text"
                  value={item.label}
                  onChange={(e) =>
                    handleUpdateRow(idx, { label: e.target.value })
                  }
                  placeholder="اسم الخيار"
                  className="flex-1 min-w-[140px] px-2.5 py-1.5 bg-slate-50 border border-slate-200 rounded-lg text-xs font-bold text-slate-900 focus:outline-none focus:border-[#A92224]"
                />
                <div className="flex items-center gap-1.5 shrink-0">
                  <input
                    type="number"
                    min={0}
                    step="0.5"
                    value={item.price}
                    onChange={(e) =>
                      handleUpdateRow(idx, { price: Number(e.target.value) })
                    }
                    className="w-20 px-2 py-1.5 bg-slate-50 border border-slate-200 rounded-lg text-xs font-extrabold tabular-nums text-center focus:outline-none focus:border-[#A92224]"
                  />
                  <button
                    type="button"
                    onClick={() => handleUpdateRow(idx, { price: 0 })}
                    className={`px-2 py-1 rounded-lg text-[10.5px] font-extrabold cursor-pointer tabular-nums transition ${
                      isFree
                        ? 'bg-emerald-100 text-emerald-800'
                        : 'bg-slate-100 text-slate-600 hover:bg-emerald-50 hover:text-emerald-700'
                    }`}
                    title="تعيين كمجاني (0 ج.م)"
                  >
                    {isFree ? 'مجانًا' : `+${item.price} ج.م`}
                  </button>
                  <button
                    type="button"
                    onClick={() => handleRemoveRow(idx)}
                    aria-label="حذف الإضافة"
                    className="w-7 h-7 rounded-lg bg-rose-50 hover:bg-rose-100 text-rose-700 flex items-center justify-center cursor-pointer transition"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
};
