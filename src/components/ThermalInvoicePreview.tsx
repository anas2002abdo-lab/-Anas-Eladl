import React, { useMemo } from 'react';
import { Banknote, CreditCard, Headphones } from 'lucide-react';
import type { InvoiceDesignConfig, OfficialOrderInvoiceData } from '../shared/types.ts';
import {
  OTLOBHA_ORIGINAL_LOGO_PATH,
  formatMoneyAr,
  formatQtyDisplay,
  getVisibleMetadataRows,
  mapPaymentMethodLabelAr,
  normalizeInvoiceDesignConfig,
  recalculateInvoiceItems,
  roundMoney,
} from '../shared/invoiceTemplate.ts';

interface Props {
  invoice: OfficialOrderInvoiceData;
  design?: Partial<InvoiceDesignConfig>;
  className?: string;
}

/**
 * Pixel-accurate 85mm monochrome black-and-white thermal invoice preview.
 * Pure white background (#FFFFFF), pure black text (#000000), auto height.
 */
export const ThermalInvoicePreview: React.FC<Props> = ({ invoice, design: designInput, className = '' }) => {
  const design = useMemo(() => normalizeInvoiceDesignConfig(designInput), [designInput]);
  const metaRows = useMemo(() => getVisibleMetadataRows(invoice, design), [invoice, design]);
  const { items, itemsSubtotal } = useMemo(
    () => recalculateInvoiceItems(invoice.items || []),
    [invoice.items]
  );

  const displaySubtotal = items.length > 0 ? itemsSubtotal : roundMoney(invoice.items_subtotal);
  const deliveryFee = roundMoney(invoice.delivery_fee);
  const discountAmount = roundMoney(invoice.discount_amount);
  const extraFees = roundMoney(invoice.extra_fees);
  const totalAmount = roundMoney(invoice.total_amount);

  const padY = design.spacing_mode === 'compact' ? 12 : design.spacing_mode === 'relaxed' ? 24 : 18;
  const padX = design.spacing_mode === 'compact' ? 11 : design.spacing_mode === 'relaxed' ? 18 : 14;
  const rowGap = design.spacing_mode === 'compact' ? 3 : design.spacing_mode === 'relaxed' ? 7 : 5;
  const cellPadY = design.spacing_mode === 'compact' ? 4 : design.spacing_mode === 'relaxed' ? 8 : 6;
  const sectionGap = design.spacing_mode === 'compact' ? 7 : design.spacing_mode === 'relaxed' ? 13 : 10;

  const borderStyle =
    design.table_border_style === 'dashed'
      ? '1.5px dashed #000000'
      : design.table_border_style === 'minimal'
        ? '1px solid #000000'
        : '1.5px solid #000000';

  const cellVerticalBorder = design.table_border_style === 'minimal' ? 'none' : borderStyle;

  const pmLower = String(invoice.payment_method || 'cash').toLowerCase();
  const isCash = pmLower === 'cash' || pmLower === 'cod';
  const paymentLabel =
    String(invoice.payment_method_label_ar || '').trim() ||
    mapPaymentMethodLabelAr(invoice.payment_method);

  const showPayment = design.show_payment_method && Boolean(paymentLabel);
  const showSupport = design.show_support_phone && Boolean(String(design.support_phone || '').trim());

  // 85mm at 96dpi ≈ 321px; scale cleanly for crisp readability while preserving exact 85mm aspect proportions
  const paperPixelWidth = Math.round((design.paper_width_mm || 85) * 3.85);

  return (
    <div
      dir="rtl"
      className={`bg-white text-black mx-auto select-text border border-neutral-300 shadow-sm ${className}`}
      style={{
        width: `${paperPixelWidth}px`,
        maxWidth: '100%',
        padding: `${padY}px ${padX}px`,
        fontSize: `${design.font_size_base}px`,
        lineHeight: 1.4,
        backgroundColor: '#FFFFFF',
        color: '#000000',
      }}
    >
      {/* Original Logo Only — centered, monochrome thermal contrast */}
      {design.show_logo && (
        <div style={{ textAlign: 'center', marginBottom: `${Math.max(5, sectionGap - 2)}px` }}>
          <img
            src={design.logo_url || OTLOBHA_ORIGINAL_LOGO_PATH}
            alt="اطلبها لتوصيل الطلبات"
            referrerPolicy="no-referrer"
            style={{
              display: 'block',
              margin: '0 auto',
              maxHeight: `${design.logo_size_px}px`,
              maxWidth: '72%',
              width: 'auto',
              height: 'auto',
              objectFit: 'contain',
              filter: 'grayscale(100%) contrast(1.45)',
            }}
          />
        </div>
      )}

      {/* Solid Divider */}
      <hr style={{ border: 0, borderTop: '1.5px solid #000000', margin: `${sectionGap - 2}px 0` }} />

      {/* Ordered Metadata Rows */}
      {metaRows.length > 0 && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: `${rowGap}px` }}>
          {metaRows.map((row) => (
            <div
              key={row.key}
              style={{
                display: 'grid',
                gridTemplateColumns: 'auto 10px 1fr',
                alignItems: 'start',
                gap: '6px',
                fontSize: `${design.font_size_header}px`,
                lineHeight: 1.35,
              }}
            >
              <span style={{ fontWeight: 700, whiteSpace: 'nowrap', minWidth: '76px' }}>
                {row.label}
              </span>
              <span style={{ fontWeight: 800, textAlign: 'center' }}>:</span>
              <span
                dir={row.ltr ? 'ltr' : 'rtl'}
                className="tabular-nums"
                style={{
                  fontWeight: 800,
                  textAlign: 'left',
                  wordBreak: 'break-word',
                  overflowWrap: 'anywhere',
                }}
              >
                {row.value}
              </span>
            </div>
          ))}
        </div>
      )}

      {/* Items 4-Column Table */}
      {design.show_items_table && (
        <>
          <hr
            style={{
              border: 0,
              borderTop: '1.5px dashed #000000',
              margin: `${sectionGap}px 0`,
            }}
          />
          <div
            style={{
              border: borderStyle,
              borderRadius: design.table_border_style === 'minimal' ? '2px' : '7px',
              overflow: 'hidden',
            }}
          >
            <table
              style={{
                width: '100%',
                borderCollapse: 'collapse',
                tableLayout: 'fixed',
                fontSize: `${design.font_size_base}px`,
              }}
            >
              <thead>
                <tr>
                  <th
                    style={{
                      width: '43%',
                      background: '#EAEAEA',
                      color: '#000000',
                      fontWeight: 800,
                      padding: `${cellPadY}px 4px`,
                      borderBottom: borderStyle,
                      borderLeft: cellVerticalBorder,
                      textAlign: 'center',
                    }}
                  >
                    الصنف
                  </th>
                  <th
                    style={{
                      width: '11%',
                      background: '#EAEAEA',
                      color: '#000000',
                      fontWeight: 800,
                      padding: `${cellPadY}px 3px`,
                      borderBottom: borderStyle,
                      borderLeft: cellVerticalBorder,
                      textAlign: 'center',
                    }}
                  >
                    العدد
                  </th>
                  <th
                    style={{
                      width: '22%',
                      background: '#EAEAEA',
                      color: '#000000',
                      fontWeight: 800,
                      padding: `${cellPadY}px 3px`,
                      borderBottom: borderStyle,
                      borderLeft: cellVerticalBorder,
                      textAlign: 'center',
                    }}
                  >
                    السعر
                  </th>
                  <th
                    style={{
                      width: '24%',
                      background: '#EAEAEA',
                      color: '#000000',
                      fontWeight: 800,
                      padding: `${cellPadY}px 3px`,
                      borderBottom: borderStyle,
                      textAlign: 'center',
                    }}
                  >
                    الإجمالي
                  </th>
                </tr>
              </thead>
              <tbody>
                {(items.length > 0
                  ? items
                  : [
                      {
                        id: 'fallback_1',
                        name_ar: invoice.free_order_text || 'طلب مباشر',
                        qty: 1,
                        unit_price: displaySubtotal,
                        line_total: displaySubtotal,
                      },
                    ]
                ).map((item, idx, arr) => {
                  const isLast = idx === arr.length - 1;
                  const rowBottom = isLast ? 'none' : borderStyle;
                  return (
                    <tr key={item.id || `row_${idx}`}>
                      <td
                        style={{
                          padding: `${cellPadY}px 5px`,
                          borderBottom: rowBottom,
                          borderLeft: cellVerticalBorder,
                          textAlign: 'right',
                          fontWeight: 700,
                          wordBreak: 'break-word',
                          overflowWrap: 'anywhere',
                          verticalAlign: 'middle',
                        }}
                      >
                        <div>{item.name_ar}</div>
                        {Array.isArray(item.addons) && item.addons.length > 0 && (
                          <div style={{ fontSize: `${Math.max(9, design.font_size_base - 2)}px`, fontWeight: 600 }}>
                            {item.addons
                              .map((a) =>
                                roundMoney(a.price) > 0
                                  ? `${a.label} (+${roundMoney(a.price).toFixed(2)})`
                                  : a.label
                              )
                              .join(' · ')}
                          </div>
                        )}
                      </td>
                      <td
                        className="tabular-nums"
                        style={{
                          padding: `${cellPadY}px 2px`,
                          borderBottom: rowBottom,
                          borderLeft: cellVerticalBorder,
                          textAlign: 'center',
                          fontWeight: 800,
                          whiteSpace: 'nowrap',
                          verticalAlign: 'middle',
                        }}
                      >
                        {formatQtyDisplay(item.qty)}
                      </td>
                      <td
                        className="tabular-nums"
                        style={{
                          padding: `${cellPadY}px 2px`,
                          borderBottom: rowBottom,
                          borderLeft: cellVerticalBorder,
                          textAlign: 'center',
                          fontWeight: 700,
                          whiteSpace: 'nowrap',
                          fontSize: `${Math.max(9.5, design.font_size_base - 0.5)}px`,
                          verticalAlign: 'middle',
                        }}
                      >
                        {formatMoneyAr(item.unit_price)}
                      </td>
                      <td
                        className="tabular-nums"
                        style={{
                          padding: `${cellPadY}px 2px`,
                          borderBottom: rowBottom,
                          textAlign: 'center',
                          fontWeight: 800,
                          whiteSpace: 'nowrap',
                          fontSize: `${Math.max(9.5, design.font_size_base - 0.5)}px`,
                          verticalAlign: 'middle',
                        }}
                      >
                        {formatMoneyAr(item.line_total)}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </>
      )}

      {/* Totals Breakdown */}
      <div style={{ marginTop: `${sectionGap}px` }}>
        <div
          style={{
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'baseline',
            gap: '8px',
            fontSize: `${design.font_size_header}px`,
            fontWeight: 800,
            padding: `${Math.max(2, rowGap - 1)}px 2px`,
          }}
        >
          <span>مجموع الأصناف :</span>
          <span className="tabular-nums whitespace-nowrap">{formatMoneyAr(displaySubtotal)}</span>
        </div>

        {design.show_delivery_fee && (
          <>
            <hr
              style={{
                border: 0,
                borderTop: '1.5px dashed #000000',
                margin: `${Math.max(3, rowGap)}px 0`,
              }}
            />
            <div
              style={{
                display: 'flex',
                justifyContent: 'space-between',
                alignItems: 'baseline',
                gap: '8px',
                fontSize: `${design.font_size_header}px`,
                fontWeight: 800,
                padding: `${Math.max(2, rowGap - 1)}px 2px`,
              }}
            >
              <span>رسوم التوصيل :</span>
              <span className="tabular-nums whitespace-nowrap">{formatMoneyAr(deliveryFee)}</span>
            </div>
          </>
        )}

        {design.show_discount && discountAmount > 0 && (
          <div
            style={{
              display: 'flex',
              justifyContent: 'space-between',
              alignItems: 'baseline',
              gap: '8px',
              fontSize: `${design.font_size_header}px`,
              fontWeight: 800,
              padding: `${Math.max(2, rowGap - 1)}px 2px`,
            }}
          >
            <span>الخصم :</span>
            <span className="tabular-nums whitespace-nowrap">-{formatMoneyAr(discountAmount)}</span>
          </div>
        )}

        {design.show_extra_fees && extraFees > 0 && (
          <div
            style={{
              display: 'flex',
              justifyContent: 'space-between',
              alignItems: 'baseline',
              gap: '8px',
              fontSize: `${design.font_size_header}px`,
              fontWeight: 800,
              padding: `${Math.max(2, rowGap - 1)}px 2px`,
            }}
          >
            <span>{invoice.extra_fees_label_ar || 'رسوم إضافية'} :</span>
            <span className="tabular-nums whitespace-nowrap">{formatMoneyAr(extraFees)}</span>
          </div>
        )}

        {/* Prominent Black Grand Total Bar */}
        <div
          style={{
            marginTop: `${sectionGap - 1}px`,
            backgroundColor: '#000000',
            color: '#FFFFFF',
            borderRadius: '7px',
            padding: `${Math.max(6, cellPadY + 1)}px 10px`,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: '8px',
            fontSize: `${design.font_size_total}px`,
            fontWeight: 900,
            lineHeight: 1.25,
          }}
        >
          <span>الإجمالي الكلي :</span>
          <span className="tabular-nums whitespace-nowrap">{formatMoneyAr(totalAmount)}</span>
        </div>
      </div>

      {/* Footer Strip: Payment Method + Customer Support */}
      {(showPayment || showSupport) && (
        <>
          <hr
            style={{
              border: 0,
              borderTop: '1.5px dashed #000000',
              margin: `${sectionGap}px 0`,
            }}
          />
          <div
            style={{
              display: 'grid',
              gridTemplateColumns: showPayment && showSupport ? '1fr 1.5px 1fr' : '1fr',
              alignItems: 'center',
              gap: '8px',
            }}
          >
            {showPayment && (
              <div
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  gap: '6px',
                  minWidth: 0,
                }}
              >
                {isCash ? (
                  <Banknote className="w-6 h-6 text-black shrink-0" strokeWidth={2} />
                ) : (
                  <CreditCard className="w-6 h-6 text-black shrink-0" strokeWidth={2} />
                )}
                <div style={{ display: 'flex', flexDirection: 'column', minWidth: 0, lineHeight: 1.3 }}>
                  <span style={{ fontSize: `${Math.max(10, design.font_size_base - 0.5)}px`, fontWeight: 700 }}>
                    طريقة الدفع :
                  </span>
                  <span style={{ fontSize: `${Math.max(10.5, design.font_size_base)}px`, fontWeight: 900 }}>
                    {paymentLabel}
                  </span>
                </div>
              </div>
            )}

            {showPayment && showSupport && (
              <div style={{ width: '1.5px', height: '36px', backgroundColor: '#000000', justifySelf: 'center' }} />
            )}

            {showSupport && (
              <div
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  gap: '6px',
                  minWidth: 0,
                }}
              >
                <div
                  style={{
                    display: 'flex',
                    flexDirection: 'column',
                    textAlign: 'center',
                    minWidth: 0,
                    lineHeight: 1.3,
                  }}
                >
                  <span style={{ fontSize: `${Math.max(10, design.font_size_base - 0.5)}px`, fontWeight: 700 }}>
                    خدمة العملاء
                  </span>
                  <span
                    dir="ltr"
                    className="tabular-nums"
                    style={{ fontSize: `${Math.max(10.5, design.font_size_base)}px`, fontWeight: 900 }}
                  >
                    {design.support_phone}
                  </span>
                </div>
                <Headphones className="w-6 h-6 text-black shrink-0" strokeWidth={2} />
              </div>
            )}
          </div>
        </>
      )}

      {/* Closing Banner */}
      {design.show_footer_message && String(design.footer_message || '').trim() && (
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: '8px',
            marginTop: `${sectionGap + 2}px`,
          }}
        >
          <span style={{ flex: 1, height: '1.5px', backgroundColor: '#000000' }} />
          <span
            style={{
              fontSize: `${Math.max(11, design.font_size_header - 0.5)}px`,
              fontWeight: 900,
              textAlign: 'center',
              whiteSpace: 'nowrap',
            }}
          >
            {design.footer_message}
          </span>
          <span style={{ flex: 1, height: '1.5px', backgroundColor: '#000000' }} />
        </div>
      )}
    </div>
  );
};
