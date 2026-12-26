import React from 'react';
import { Gift, Minus, Package, Plus, Store } from 'lucide-react';
import type { StorefrontProductCard } from '../../shared/types';
import { sizedMediaUrl } from '../../lib/mediaUrl';

interface Props {
  product: StorefrontProductCard;
  cartQty: number;
  onOpenDetails: (productId: string) => void;
  onAdd: (product: StorefrontProductCard) => void;
  onDecrement: (productId: string) => void;
}

export const OtlobhaProductCard: React.FC<Props> = ({
  product,
  cartQty,
  onOpenDetails,
  onAdd,
  onDecrement,
}) => {
  const hasDiscount =
    product.sale_price !== null &&
    product.sale_price !== undefined &&
    product.sale_price < product.base_price;
  const effPrice = hasDiscount ? Number(product.sale_price) : Number(product.base_price);
  const discountPct =
    product.discount_percent > 0
      ? product.discount_percent
      : hasDiscount && product.base_price > 0
      ? Math.round(((product.base_price - effPrice) / product.base_price) * 100)
      : 0;

  const isStoreClosed = product.merchant_is_open === false;

  return (
    <article className="bg-white rounded-[22px] border border-[#EAECEF] shadow-[0_6px_16px_rgba(15,23,42,0.05)] transition-all duration-200 flex flex-col overflow-hidden group aspect-[0.57] lg:aspect-auto">
      {/* Large, Crystal-Clear Square Product Showcase */}
      <div
        onClick={() => onOpenDetails(product.id)}
        className="relative aspect-square shrink-0 bg-gradient-to-b from-[#FAFAFA] to-[#F3F4F6] p-1.5 flex items-center justify-center cursor-pointer overflow-hidden"
      >
        {product.image_url ? (
          <img
            src={sizedMediaUrl(product.image_thumb_url || product.image_url, 420)}
            alt={product.name_ar}
            loading="lazy"
            referrerPolicy="no-referrer"
            className="w-full h-full object-contain group-hover:scale-[1.04] transition-transform duration-300"
          />
        ) : (
          <div className="w-20 h-20 rounded-2xl bg-[#FEF2F2] text-[#A92224]/70 flex items-center justify-center">
            <Package className="w-9 h-9" />
          </div>
        )}

        {/* Single disciplined top-right discount/offer indicator */}
        {discountPct > 0 ? (
          <div className="absolute top-[9px] right-[9px] px-2 py-[3.5px] rounded-[10px] bg-[#A92224] text-white text-[10.5px] font-black shadow-[0_2px_8px_rgba(169,34,36,0.2)] tabular-nums">
            خصم {discountPct}%
          </div>
        ) : product.is_offer ? (
          <div className="absolute top-[9px] right-[9px] px-2 py-[3.5px] rounded-[10px] bg-[#F5A623] text-[#3B180E] text-[10.5px] font-black">
            عرض
          </div>
        ) : null}
        {isStoreClosed && (
          <div className="absolute top-[9px] left-[9px] px-2 py-[3.5px] rounded-[10px] bg-rose-600 text-white text-[10px] font-black">
            المتجر مغلق
          </div>
        )}

        {/* Floating Quick Add (+) or Quantity Stepper */}
        <div
          onClick={(e) => e.stopPropagation()}
          className="absolute bottom-[9px] left-[9px] z-10"
        >
          {isStoreClosed ? (
            <span className="px-[9px] py-[5px] rounded-[14px] bg-slate-100 border border-slate-200 text-rose-700 text-[10px] font-extrabold">
              مغلق حاليًا
            </span>
          ) : cartQty > 0 ? (
            <div className="flex items-center bg-[#A92224] text-white rounded-[28px] px-1 py-[3.5px] shadow-[0_4px_12px_rgba(169,34,36,0.25)]">
              <button
                type="button"
                onClick={() => onAdd(product)}
                aria-label="زيادة الكمية"
                className="w-7 h-7 rounded-full bg-white/20 hover:bg-white/25 flex items-center justify-center cursor-pointer transition-colors"
              >
                <Plus className="w-4 h-4" />
              </button>
              <span className="px-2 text-center text-[12.5px] font-black tabular-nums">{cartQty}</span>
              <button
                type="button"
                onClick={() => onDecrement(product.id)}
                aria-label="تقليل الكمية"
                className="w-7 h-7 rounded-full bg-white/20 hover:bg-white/25 flex items-center justify-center cursor-pointer transition-colors"
              >
                <Minus className="w-4 h-4" />
              </button>
            </div>
          ) : (
            <button
              type="button"
              onClick={() => onAdd(product)}
              aria-label="إضافة سريعة للسلة"
              className="w-[38px] h-[38px] rounded-full bg-white border border-slate-200 text-[#A92224] shadow-[0_4px_12px_rgba(15,23,42,0.15)] flex items-center justify-center transition-all duration-200 active:scale-95 cursor-pointer"
            >
              <Plus className="w-[22px] h-[22px] stroke-[2.5]" />
            </button>
          )}
        </div>
      </div>

      {/* Clean Editorial Metadata & Bold Price */}
      <div
        onClick={() => onOpenDetails(product.id)}
        className="px-[11px] pt-[9px] pb-2.5 flex-1 flex flex-col justify-between cursor-pointer"
      >
        <div>
          <div className="flex items-center gap-[5px] text-[10.5px] font-extrabold truncate">
            <span className="text-[#A92224] font-bold truncate">
              {product.brand || product.category_name || 'اطلبها'}
            </span>
            {product.size_label && (
              <>
                <span aria-hidden="true" className="text-slate-300">·</span>
                <span className="text-slate-500 truncate">{product.size_label}</span>
              </>
            )}
          </div>
          <h4 className="text-[13px] font-extrabold text-[#0F172A] leading-[1.25] line-clamp-2 mt-[3px]">
            {product.name_ar}
          </h4>
        </div>

        <div>
          {/* Bold Tabular Price Row */}
          <div className="flex items-baseline gap-[3px] flex-wrap">
            <span className="text-[16px] font-black text-[#0F172A] tabular-nums">
              {effPrice.toLocaleString('ar-EG')}
              <span className="text-[10.5px] font-bold text-slate-600 mr-[3px]">ج.م</span>
            </span>
            {hasDiscount && (
              <span className="text-[11px] text-slate-400 line-through tabular-nums mr-[3px]">
                {product.base_price.toLocaleString('ar-EG')}
              </span>
            )}
          </div>

          {/* Quiet Store Metadata Footer */}
          <div className="flex items-center justify-between gap-1 text-[10.5px] mt-[5px] pt-[5px] border-t border-slate-100">
            <span className="text-slate-500 truncate flex items-center gap-1 font-medium">
              <Store className="w-3 h-3 text-slate-400 shrink-0" />
              <span className="truncate">{product.merchant_name}</span>
            </span>
            {product.stores_count > 1 && (
              <span className="shrink-0 font-bold text-emerald-700 text-[10.5px] tabular-nums">
                {product.stores_count} متاجر
              </span>
            )}
          </div>

          {Array.isArray(product.addons) && product.addons.length > 0 && (
            <div className="text-[10.5px] font-bold text-orange-700 truncate">
              + إضافات وخيارات متاحة ({product.addons.length})
            </div>
          )}

          {product.active_deal && (
            <div className="flex items-center gap-1 text-[10.5px] font-bold text-[#86191B] pt-0.5 truncate">
              <Gift className="w-3 h-3 text-[#D97706] shrink-0" />
              <span className="truncate">{product.active_deal.title_ar}</span>
            </div>
          )}
        </div>
      </div>
    </article>
  );
};
