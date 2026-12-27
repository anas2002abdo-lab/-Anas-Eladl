import {
  doublePrecision,
  index,
  integer,
  pgTable,
  primaryKey,
  serial,
  text,
  timestamp,
} from 'drizzle-orm/pg-core';

// Firebase Auth linked users table
export const users = pgTable('users', {
  id: serial('id').primaryKey(),
  uid: text('uid').notNull().unique(),
  email: text('email').notNull(),
  createdAt: timestamp('created_at').defaultNow(),
});

// Internal durability coordination metadata
export const cloudSqlMeta = pgTable('cloud_sql_meta', {
  key: text('key').primaryKey(),
  value: text('value').notNull(),
  updated_at: timestamp('updated_at').defaultNow().notNull(),
});

// 1. Platform Configuration & RBAC Tables
export const serviceConfigs = pgTable('service_configs', {
  service_key: text('service_key').primaryKey(),
  name_ar: text('name_ar').notNull(),
  name_en: text('name_en').notNull(),
  is_enabled: integer('is_enabled').notNull().default(1),
  requires_license: integer('requires_license').notNull().default(0),
  license_ready: integer('license_ready').notNull().default(1),
  min_order_amount: doublePrecision('min_order_amount').notNull().default(0),
  maintenance_msg_ar: text('maintenance_msg_ar').notNull().default(''),
  updated_at: text('updated_at').notNull().default(''),
});

export const serviceZones = pgTable('service_zones', {
  id: text('id').primaryKey(),
  name_ar: text('name_ar').notNull(),
  name_en: text('name_en').notNull(),
  zone_type: text('zone_type').notNull(),
  center_lat: doublePrecision('center_lat').notNull(),
  center_lng: doublePrecision('center_lng').notNull(),
  radius_km: doublePrecision('radius_km').notNull().default(2.5),
  remote_area_fee: doublePrecision('remote_area_fee').notNull().default(0),
  is_active: integer('is_active').notNull().default(1),
});

export const pricingRules = pgTable('pricing_rules', {
  id: text('id').primaryKey(),
  rule_code: text('rule_code').notNull(),
  title_ar: text('title_ar').notNull(),
  title_en: text('title_en').notNull(),
  service_type: text('service_type').notNull(),
  vehicle_type: text('vehicle_type').notNull().default('all'),
  base_fee: doublePrecision('base_fee').notNull().default(0),
  base_distance_km: doublePrecision('base_distance_km').notNull().default(2),
  per_km_rate: doublePrecision('per_km_rate').notNull().default(0),
  per_min_waiting_rate: doublePrecision('per_min_waiting_rate').notNull().default(0),
  waiting_grace_min: integer('waiting_grace_min').notNull().default(3),
  min_fare: doublePrecision('min_fare').notNull().default(0),
  express_fee: doublePrecision('express_fee').notNull().default(0),
  peak_multiplier: doublePrecision('peak_multiplier').notNull().default(1.0),
  cancellation_fee: doublePrecision('cancellation_fee').notNull().default(0),
  commission_rate: doublePrecision('commission_rate').notNull().default(10),
  captain_delivery_share_pct: doublePrecision('captain_delivery_share_pct').notNull().default(85),
  min_commission: doublePrecision('min_commission').notNull().default(0),
  max_commission: doublePrecision('max_commission').notNull().default(500),
  is_active: integer('is_active').notNull().default(1),
  updated_at: text('updated_at').notNull().default(''),
});

export const dispatchConfig = pgTable('dispatch_config', {
  id: text('id').primaryKey(),
  weight_proximity: doublePrecision('weight_proximity').notNull().default(0.5),
  weight_acceptance: doublePrecision('weight_acceptance').notNull().default(0.25),
  weight_rating: doublePrecision('weight_rating').notNull().default(0.15),
  weight_idle_time: doublePrecision('weight_idle_time').notNull().default(0.1),
  offer_timeout_sec: integer('offer_timeout_sec').notNull().default(25),
  initial_radius_km: doublePrecision('initial_radius_km').notNull().default(2.0),
  expanded_radius_km: doublePrecision('expanded_radius_km').notNull().default(5.0),
  max_radius_km: doublePrecision('max_radius_km').notNull().default(12.0),
  max_rejections_before_alert: integer('max_rejections_before_alert').notNull().default(3),
  default_cash_limit: doublePrecision('default_cash_limit').notNull().default(1000),
  auto_dispatch_enabled: integer('auto_dispatch_enabled').notNull().default(1),
  radius_step_km: doublePrecision('radius_step_km').notNull().default(2.0),
  max_dispatch_attempts: integer('max_dispatch_attempts').notNull().default(8),
  priority_mode: text('priority_mode').notNull().default('balanced'),
  updated_at: text('updated_at').notNull().default(''),
});

export const roles = pgTable('roles', {
  code: text('code').primaryKey(),
  name_ar: text('name_ar').notNull(),
  name_en: text('name_en').notNull(),
  permissions_json: text('permissions_json').notNull(),
});

export const adminUsers = pgTable('admin_users', {
  id: text('id').primaryKey(),
  email: text('email').notNull(),
  password_hash: text('password_hash').notNull(),
  full_name: text('full_name').notNull(),
  role_code: text('role_code').notNull(),
  is_active: integer('is_active').notNull().default(1),
  token_version: integer('token_version').notNull().default(0),
  custom_permissions_json: text('custom_permissions_json'),
  last_login_at: text('last_login_at'),
  created_at: text('created_at').notNull().default(''),
});

export const userSessions = pgTable(
  'user_sessions',
  {
    id: text('id').primaryKey(),
    user_id: text('user_id').notNull(),
    user_role: text('user_role').notNull(),
    refresh_token_hash: text('refresh_token_hash').notNull(),
    expires_at: text('expires_at').notNull(),
    revoked_at: text('revoked_at'),
    ip_address: text('ip_address'),
    user_agent: text('user_agent'),
    created_at: text('created_at').notNull().default(''),
  },
  (table) => [index('pg_idx_user_sessions_user').on(table.user_id, table.user_role)]
);

export const pushDeviceTokens = pgTable(
  'push_device_tokens',
  {
    id: text('id').primaryKey(),
    user_id: text('user_id').notNull(),
    user_role: text('user_role').notNull(),
    fcm_token: text('fcm_token').notNull(),
    device_id: text('device_id'),
    platform: text('platform').notNull().default('android'),
    app_version: text('app_version'),
    device_label: text('device_label'),
    is_active: integer('is_active').notNull().default(1),
    last_seen_at: text('last_seen_at').notNull().default(''),
    created_at: text('created_at').notNull().default(''),
    updated_at: text('updated_at').notNull().default(''),
  },
  (table) => [index('pg_idx_push_tokens_user').on(table.user_id, table.user_role)]
);

export const financialModelSettings = pgTable('financial_model_settings', {
  id: text('id').primaryKey(),
  config_json: text('config_json').notNull(),
  updated_at: text('updated_at').notNull().default(''),
});

export const invoiceDesignSettings = pgTable('invoice_design_settings', {
  id: text('id').primaryKey(),
  config_json: text('config_json').notNull(),
  updated_at: text('updated_at').notNull().default(''),
});

export const paymentSettings = pgTable('payment_settings', {
  id: text('id').primaryKey(),
  cod_enabled: integer('cod_enabled').notNull().default(1),
  network_pos_enabled: integer('network_pos_enabled').notNull().default(1),
  wallet_enabled: integer('wallet_enabled').notNull().default(1),
  online_card_enabled: integer('online_card_enabled').notNull().default(0),
  cod_max_amount: doublePrecision('cod_max_amount').notNull().default(5000),
  network_min_amount: doublePrecision('network_min_amount').notNull().default(10),
  cod_instructions_ar: text('cod_instructions_ar').notNull().default(''),
  network_instructions_ar: text('network_instructions_ar').notNull().default(''),
  wallet_instructions_ar: text('wallet_instructions_ar').notNull().default(''),
  vodafone_cash_enabled: integer('vodafone_cash_enabled').notNull().default(1),
  vodafone_cash_number: text('vodafone_cash_number').notNull().default(''),
  vodafone_cash_instructions_ar: text('vodafone_cash_instructions_ar').notNull().default(''),
  instapay_enabled: integer('instapay_enabled').notNull().default(1),
  instapay_qr_image_url: text('instapay_qr_image_url').notNull().default(''),
  instapay_link: text('instapay_link').notNull().default(''),
  instapay_instructions_ar: text('instapay_instructions_ar').notNull().default(''),
  admin_whatsapp_number: text('admin_whatsapp_number').notNull().default(''),
  updated_at: text('updated_at').notNull().default(''),
});

export const coupons = pgTable('coupons', {
  id: text('id').primaryKey(),
  code: text('code').notNull(),
  applicable_services_json: text('applicable_services_json').notNull(),
  discount_type: text('discount_type').notNull(),
  discount_value: doublePrecision('discount_value').notNull(),
  max_discount: doublePrecision('max_discount').notNull(),
  min_order_amount: doublePrecision('min_order_amount').notNull().default(0),
  funded_by: text('funded_by').notNull().default('platform'),
  used_count: integer('used_count').notNull().default(0),
  usage_limit_total: integer('usage_limit_total').notNull().default(100),
  is_active: integer('is_active').notNull().default(1),
});

// 2. Actor Accounts (Customers, Captains, Merchants)
export const customers = pgTable(
  'customers',
  {
    id: text('id').primaryKey(),
    email: text('email'),
    phone: text('phone'),
    password_hash: text('password_hash').notNull().default(''),
    full_name: text('full_name').notNull().default('عميل اطلبها'),
    status: text('status').notNull().default('active'),
    default_zone_id: text('default_zone_id').notNull().default('zn_city_center'),
    address_landmark: text('address_landmark').notNull().default(''),
    is_email_verified: integer('is_email_verified').notNull().default(1),
    last_login_at: text('last_login_at').notNull().default(''),
    created_at: text('created_at').notNull().default(''),
    last_lat: doublePrecision('last_lat'),
    last_lng: doublePrecision('last_lng'),
    location_updated_at: text('location_updated_at'),
    token_version: integer('token_version').notNull().default(0),
    age: integer('age'),
    country: text('country').notNull().default('مصر'),
    city: text('city').notNull().default('المنزلة'),
    secondary_phone: text('secondary_phone'),
    google_uid: text('google_uid'),
    auth_provider: text('auth_provider').notNull().default('email'),
    profile_completed: integer('profile_completed').notNull().default(0),
  },
  (table) => [index('pg_idx_customers_phone').on(table.phone)]
);

export const captains = pgTable(
  'captains',
  {
    id: text('id').primaryKey(),
    user_id: text('user_id').notNull(),
    username: text('username'),
    password_hash: text('password_hash').notNull().default(''),
    full_name: text('full_name').notNull(),
    phone: text('phone').notNull(),
    national_id: text('national_id').notNull(),
    city: text('city').notNull().default('المنزلة'),
    zone_name: text('zone_name').notNull(),
    vehicle_type: text('vehicle_type').notNull(),
    vehicle_model: text('vehicle_model').notNull(),
    plate_number: text('plate_number').notNull(),
    is_eligible_for_rides: integer('is_eligible_for_rides').notNull().default(0),
    allowed_services_json: text('allowed_services_json').notNull(),
    verification_status: text('verification_status').notNull().default('under_review'),
    rejection_reason: text('rejection_reason'),
    availability_status: text('availability_status').notNull().default('offline'),
    lat: doublePrecision('lat').notNull(),
    lng: doublePrecision('lng').notNull(),
    cash_on_hand: doublePrecision('cash_on_hand').notNull().default(0),
    cash_limit: doublePrecision('cash_limit').notNull().default(1000),
    rating_avg: doublePrecision('rating_avg').notNull().default(5.0),
    acceptance_rate: doublePrecision('acceptance_rate').notNull().default(95.0),
    cancellation_rate: doublePrecision('cancellation_rate').notNull().default(0.0),
    completed_count: integer('completed_count').notNull().default(0),
    idle_minutes: integer('idle_minutes').notNull().default(15),
    location_updated_at: text('location_updated_at'),
    total_penalties: doublePrecision('total_penalties').notNull().default(0),
    token_version: integer('token_version').notNull().default(0),
    email: text('email'),
    avatar_url: text('avatar_url').notNull().default(''),
    vehicle_brand: text('vehicle_brand').notNull().default(''),
    vehicle_color: text('vehicle_color').notNull().default(''),
    residence_id: text('residence_id').notNull().default(''),
    insurance_number: text('insurance_number').notNull().default(''),
    license_number: text('license_number').notNull().default(''),
    registration_number: text('registration_number').notNull().default(''),
    can_publish_private_travel: integer('can_publish_private_travel').notNull().default(0),
    can_publish_public_travel: integer('can_publish_public_travel').notNull().default(0),
  },
  (table) => [index('pg_idx_captains_verif').on(table.verification_status, table.availability_status)]
);

export const captainDocuments = pgTable('captain_documents', {
  id: text('id').primaryKey(),
  captain_id: text('captain_id').notNull(),
  doc_type: text('doc_type').notNull(),
  label_ar: text('label_ar').notNull(),
  review_status: text('review_status').notNull().default('pending'),
  expires_at: text('expires_at'),
  review_note: text('review_note'),
  image_url: text('image_url'),
});

export const captainRatings = pgTable('captain_ratings', {
  id: text('id').primaryKey(),
  captain_id: text('captain_id').notNull(),
  captain_name: text('captain_name').notNull(),
  customer_name: text('customer_name').notNull(),
  customer_phone: text('customer_phone'),
  ref_type: text('ref_type').notNull(),
  ref_id: text('ref_id').notNull(),
  ref_number: text('ref_number').notNull(),
  final_amount: doublePrecision('final_amount').notNull().default(0),
  rating: integer('rating'),
  comment: text('comment').notNull().default(''),
  status: text('status').notNull().default('pending'),
  created_at: text('created_at').notNull().default(''),
  submitted_at: text('submitted_at'),
  customer_id: text('customer_id'),
});

export const merchants = pgTable(
  'merchants',
  {
    id: text('id').primaryKey(),
    email: text('email'),
    password_hash: text('password_hash').notNull().default(''),
    business_name_ar: text('business_name_ar').notNull(),
    business_name_en: text('business_name_en').notNull(),
    merchant_type: text('merchant_type').notNull(),
    branch_name: text('branch_name').notNull(),
    zone_name: text('zone_name').notNull(),
    phone: text('phone').notNull(),
    whatsapp_phone: text('whatsapp_phone').notNull().default(''),
    owner_name: text('owner_name').notNull().default(''),
    owner_national_id: text('owner_national_id').notNull().default(''),
    address_detail: text('address_detail').notNull().default(''),
    commercial_reg_no: text('commercial_reg_no').notNull().default(''),
    license_doc_url: text('license_doc_url').notNull().default(''),
    payout_method: text('payout_method').notNull().default('vodafone_cash'),
    payout_account: text('payout_account').notNull().default(''),
    working_hours: text('working_hours').notNull().default('09:00 ص - 12:00 م'),
    terms_accepted: integer('terms_accepted').notNull().default(0),
    terms_accepted_at: text('terms_accepted_at'),
    image_url: text('image_url').notNull().default(''),
    commission_rate: doublePrecision('commission_rate').notNull().default(10),
    verification_status: text('verification_status').notNull().default('pending'),
    supports_free_order: integer('supports_free_order').notNull().default(1),
    is_open_now: integer('is_open_now').notNull().default(1),
    pharmacy_license_no: text('pharmacy_license_no'),
    pharmacist_name: text('pharmacist_name'),
    syndicate_no: text('syndicate_no'),
    orders_count: integer('orders_count').notNull().default(0),
    is_email_verified: integer('is_email_verified').notNull().default(0),
    lat: doublePrecision('lat'),
    lng: doublePrecision('lng'),
    token_version: integer('token_version').notNull().default(0),
    swipe_deck_product_id: text('swipe_deck_product_id').notNull().default(''),
    swipe_deck_index: integer('swipe_deck_index').notNull().default(0),
    cover_image_url: text('cover_image_url').notNull().default(''),
    description_ar: text('description_ar').notNull().default(''),
    share_slug: text('share_slug'),
    activity_category: text('activity_category').default(''),
    onboarding_application_id: text('onboarding_application_id').default(''),
    avg_prep_minutes: integer('avg_prep_minutes').default(15),
    cuisine_type: text('cuisine_type').default(''),
    tax_card_no: text('tax_card_no').default(''),
    health_cert_no: text('health_cert_no').default(''),
    dedicated_captain_ids_json: text('dedicated_captain_ids_json').notNull().default('[]'),
    dedicated_captains_only: integer('dedicated_captains_only').notNull().default(0),
  },
  (table) => [index('pg_idx_merchants_status').on(table.verification_status, table.merchant_type)]
);

// 3. Catalog, Categories, Master Products & Store Products
export const categories = pgTable(
  'categories',
  {
    id: text('id').primaryKey(),
    scope: text('scope').notNull(),
    merchant_id: text('merchant_id'),
    name_ar: text('name_ar').notNull(),
    name_en: text('name_en').notNull(),
    image_url: text('image_url').notNull().default(''),
    sort_order: integer('sort_order').notNull().default(0),
    is_offers_section: integer('is_offers_section').notNull().default(0),
    is_active: integer('is_active').notNull().default(1),
    group_key: text('group_key').notNull().default('groceries'),
    group_name_ar: text('group_name_ar').notNull().default('المقاضي'),
    parent_id: text('parent_id'),
    level: integer('level').notNull().default(0),
    full_path_ar: text('full_path_ar').notNull().default(''),
  },
  (table) => [index('pg_idx_categories_merchant').on(table.merchant_id, table.is_active)]
);

export const masterProducts = pgTable(
  'master_products',
  {
    id: text('id').primaryKey(),
    canonical_name_ar: text('canonical_name_ar').notNull(),
    canonical_name_en: text('canonical_name_en').notNull().default(''),
    trade_name: text('trade_name').notNull().default(''),
    brand: text('brand').notNull().default(''),
    category_id: text('category_id'),
    barcode: text('barcode'),
    size_value: doublePrecision('size_value'),
    size_unit: text('size_unit').notNull().default(''),
    size_label: text('size_label').notNull().default(''),
    image_url: text('image_url').notNull().default(''),
    description: text('description').notNull().default(''),
    usage_notes: text('usage_notes').notNull().default(''),
    ingredients: text('ingredients').notNull().default(''),
    approval_status: text('approval_status').notNull().default('approved'),
    merged_into_id: text('merged_into_id'),
    normalized_key: text('normalized_key').notNull().default(''),
    created_by: text('created_by').notNull().default('system'),
    created_at: text('created_at').notNull().default(''),
    updated_at: text('updated_at').notNull().default(''),
  },
  (table) => [
    index('pg_idx_master_products_barcode').on(table.barcode),
    index('pg_idx_master_products_norm_key').on(table.normalized_key),
  ]
);

export const productAttributes = pgTable('product_attributes', {
  id: text('id').primaryKey(),
  master_product_id: text('master_product_id').notNull(),
  attr_key: text('attr_key').notNull(),
  attr_value: text('attr_value').notNull(),
  created_at: text('created_at').notNull().default(''),
});

export const productImages = pgTable('product_images', {
  id: text('id').primaryKey(),
  master_product_id: text('master_product_id').notNull(),
  image_url: text('image_url').notNull(),
  is_primary: integer('is_primary').notNull().default(0),
  sort_order: integer('sort_order').notNull().default(0),
  created_at: text('created_at').notNull().default(''),
});

export const products = pgTable(
  'products',
  {
    id: text('id').primaryKey(),
    merchant_id: text('merchant_id').notNull(),
    category_id: text('category_id').notNull(),
    name_ar: text('name_ar').notNull(),
    name_en: text('name_en').notNull(),
    description: text('description').notNull().default(''),
    image_url: text('image_url').notNull().default(''),
    base_price: doublePrecision('base_price').notNull().default(0),
    sale_price: doublePrecision('sale_price'),
    is_offer: integer('is_offer').notNull().default(0),
    stock_quantity: integer('stock_quantity').notNull().default(0),
    low_stock_threshold: integer('low_stock_threshold').notNull().default(5),
    requires_prescription: integer('requires_prescription').notNull().default(0),
    addons_text: text('addons_text').notNull().default(''),
    is_available: integer('is_available').notNull().default(1),
    created_at: text('created_at').notNull().default(''),
    updated_at: text('updated_at').notNull().default(''),
    product_code: text('product_code'),
    master_product_id: text('master_product_id'),
    brand: text('brand').notNull().default(''),
    size_label: text('size_label').notNull().default(''),
    size_value: doublePrecision('size_value'),
    size_unit: text('size_unit').notNull().default(''),
    barcode: text('barcode'),
    merchant_sku: text('merchant_sku').notNull().default(''),
    min_order_qty: integer('min_order_qty').notNull().default(1),
    purchase_count: integer('purchase_count').notNull().default(0),
    is_weighted: integer('is_weighted').notNull().default(0),
    weight_step: doublePrecision('weight_step').notNull().default(0.25),
    weight_unit: text('weight_unit').notNull().default('كجم'),
    prep_time_minutes: integer('prep_time_minutes').default(15),
    variants_json: text('variants_json').default('[]'),
    addons_json: text('addons_json').default('[]'),
    meal_section: text('meal_section').default(''),
  },
  (table) => [
    index('pg_idx_products_merchant').on(table.merchant_id, table.is_available),
    index('pg_idx_products_master').on(table.master_product_id, table.is_available),
    index('pg_idx_products_category').on(table.category_id, table.is_available),
  ]
);

export const productMatchingRequests = pgTable('product_matching_requests', {
  id: text('id').primaryKey(),
  merchant_id: text('merchant_id').notNull(),
  requested_by: text('requested_by').notNull().default(''),
  product_name_ar: text('product_name_ar').notNull(),
  product_name_en: text('product_name_en').notNull().default(''),
  brand: text('brand').notNull().default(''),
  category_id: text('category_id'),
  category_path: text('category_path').notNull().default(''),
  barcode: text('barcode'),
  size_value: doublePrecision('size_value'),
  size_unit: text('size_unit').notNull().default(''),
  size_label: text('size_label').notNull().default(''),
  image_url: text('image_url').notNull().default(''),
  description: text('description').notNull().default(''),
  proposed_price: doublePrecision('proposed_price').notNull().default(0),
  proposed_sale_price: doublePrecision('proposed_sale_price'),
  proposed_stock: integer('proposed_stock').notNull().default(10),
  merchant_sku: text('merchant_sku').notNull().default(''),
  suggested_master_id: text('suggested_master_id'),
  match_confidence: text('match_confidence').notNull().default('none'),
  batch_id: text('batch_id').notNull().default(''),
  source_file_name: text('source_file_name').notNull().default(''),
  enriched_from_master: integer('enriched_from_master').notNull().default(0),
  status: text('status').notNull().default('pending'),
  admin_note: text('admin_note').notNull().default(''),
  reviewed_by: text('reviewed_by'),
  reviewed_at: text('reviewed_at'),
  created_at: text('created_at').notNull().default(''),
  is_weighted: integer('is_weighted').notNull().default(0),
  weight_step: doublePrecision('weight_step').notNull().default(0.25),
  weight_unit: text('weight_unit').notNull().default('كجم'),
});

export const productDeals = pgTable('product_deals', {
  id: text('id').primaryKey(),
  merchant_id: text('merchant_id'),
  product_id: text('product_id'),
  master_product_id: text('master_product_id'),
  deal_type: text('deal_type').notNull().default('bundle_discount'),
  title_ar: text('title_ar').notNull(),
  subtitle_ar: text('subtitle_ar').notNull().default(''),
  required_qty: integer('required_qty').notNull().default(1),
  free_qty: integer('free_qty').notNull().default(0),
  discount_amount: doublePrecision('discount_amount').notNull().default(0),
  discount_percent: doublePrecision('discount_percent').notNull().default(0),
  gift_product_ids_json: text('gift_product_ids_json').notNull().default('[]'),
  bundle_product_ids_json: text('bundle_product_ids_json').notNull().default('[]'),
  min_amount: doublePrecision('min_amount').notNull().default(0),
  is_active: integer('is_active').notNull().default(1),
  starts_at: text('starts_at'),
  ends_at: text('ends_at'),
  created_at: text('created_at').notNull().default(''),
});

export const catalogMergeAudit = pgTable('catalog_merge_audit', {
  id: text('id').primaryKey(),
  action: text('action').notNull(),
  source_master_id: text('source_master_id'),
  target_master_id: text('target_master_id'),
  listing_id: text('listing_id'),
  actor_name: text('actor_name').notNull().default('المدير العام'),
  reason: text('reason').notNull().default(''),
  details_json: text('details_json').notNull().default('{}'),
  created_at: text('created_at').notNull().default(''),
});

export const storefrontBanners = pgTable('storefront_banners', {
  id: text('id').primaryKey(),
  title_ar: text('title_ar').notNull(),
  subtitle_ar: text('subtitle_ar').notNull().default(''),
  badge_ar: text('badge_ar').notNull().default(''),
  banner_type: text('banner_type').notNull().default('hero'),
  image_url: text('image_url').notNull().default(''),
  cta_label: text('cta_label').notNull().default('تسوّق الآن'),
  target_filter: text('target_filter').notNull().default('offers'),
  target_category_id: text('target_category_id'),
  target_merchant_id: text('target_merchant_id'),
  accent_color: text('accent_color').notNull().default('#A92224'),
  sort_order: integer('sort_order').notNull().default(0),
  is_active: integer('is_active').notNull().default(1),
  created_at: text('created_at').notNull().default(''),
});

// 4. Orders, Sub-Orders (order_stores), Trips, Deliveries & Market
export const orders = pgTable(
  'orders',
  {
    id: text('id').primaryKey(),
    order_number: text('order_number').notNull(),
    customer_name: text('customer_name').notNull(),
    customer_phone: text('customer_phone').notNull(),
    merchant_id: text('merchant_id'), // Nullable / preserved when merchant is deleted
    merchant_name: text('merchant_name').notNull(),
    merchant_type: text('merchant_type').notNull(),
    captain_id: text('captain_id'),
    captain_name: text('captain_name'),
    zone_name: text('zone_name').notNull(),
    address_landmark: text('address_landmark').notNull(),
    order_channel: text('order_channel').notNull(),
    free_order_text: text('free_order_text'),
    is_express: integer('is_express').notNull().default(0),
    status: text('status').notNull(),
    subtotal: doublePrecision('subtotal').notNull().default(0),
    delivery_fee: doublePrecision('delivery_fee').notNull().default(0),
    discount_amount: doublePrecision('discount_amount').notNull().default(0),
    total_amount: doublePrecision('total_amount').notNull().default(0),
    payment_method: text('payment_method').notNull().default('cash'),
    payment_proof_image_url: text('payment_proof_image_url'),
    prescription_status: text('prescription_status'),
    prescription_image_url: text('prescription_image_url'),
    delivery_proof_image_url: text('delivery_proof_image_url'),
    pharmacist_notes: text('pharmacist_notes'),
    substitution_note: text('substitution_note'),
    created_at: text('created_at').notNull().default(''),
    customer_lat: doublePrecision('customer_lat'),
    customer_lng: doublePrecision('customer_lng'),
    customer_id: text('customer_id'),
    items_json: text('items_json').notNull().default('[]'),
    rejection_reason: text('rejection_reason'),
    ready_at: text('ready_at'),
    order_group_id: text('order_group_id'),
    order_group_number: text('order_group_number'),
    captain_picked_up_at: text('captain_picked_up_at'),
  },
  (table) => [
    index('pg_idx_orders_status').on(table.status),
    index('pg_idx_orders_customer').on(table.customer_id),
    index('pg_idx_orders_merchant').on(table.merchant_id),
  ]
);

export const orderStores = pgTable(
  'order_stores',
  {
    id: text('id').primaryKey(),
    order_id: text('order_id').notNull(),
    merchant_id: text('merchant_id').notNull(),
    merchant_name: text('merchant_name').notNull(),
    merchant_type: text('merchant_type').notNull().default('supermarket'),
    order_channel: text('order_channel').notNull().default('catalog'),
    items_json: text('items_json').notNull().default('[]'),
    free_order_text: text('free_order_text'),
    prescription_image_url: text('prescription_image_url'),
    subtotal: doublePrecision('subtotal').notNull().default(0),
    commission_rate: doublePrecision('commission_rate'),
    prep_status: text('prep_status').notNull().default('pending_merchant'),
    pharmacist_notes: text('pharmacist_notes'),
    substitution_note: text('substitution_note'),
    rejection_reason: text('rejection_reason'),
    ready_at: text('ready_at'),
    captain_picked_up_at: text('captain_picked_up_at'),
    sort_index: integer('sort_index').notNull().default(0),
    created_at: text('created_at'),
  },
  (table) => [
    index('pg_idx_order_stores_order').on(table.order_id),
    index('pg_idx_order_stores_merchant').on(table.merchant_id),
  ]
);

export const orderChatMessages = pgTable('order_chat_messages', {
  id: text('id').primaryKey(),
  order_id: text('order_id').notNull(),
  sender_role: text('sender_role').notNull(),
  sender_name: text('sender_name').notNull(),
  message_text: text('message_text').notNull().default(''),
  image_url: text('image_url'),
  is_delivery_proof: integer('is_delivery_proof').notNull().default(0),
  created_at: text('created_at').notNull().default(''),
});

export const trips = pgTable('trips', {
  id: text('id').primaryKey(),
  trip_number: text('trip_number').notNull(),
  customer_name: text('customer_name').notNull(),
  customer_phone: text('customer_phone').notNull(),
  vehicle_type: text('vehicle_type').notNull(),
  pickup_address: text('pickup_address').notNull(),
  dropoff_address: text('dropoff_address').notNull(),
  distance_km: doublePrecision('distance_km').notNull(),
  estimated_fare: doublePrecision('estimated_fare').notNull(),
  captain_id: text('captain_id'),
  captain_name: text('captain_name'),
  status: text('status').notNull().default('searching'),
  created_at: text('created_at').notNull().default(''),
  pickup_lat: doublePrecision('pickup_lat'),
  pickup_lng: doublePrecision('pickup_lng'),
  dropoff_lat: doublePrecision('dropoff_lat'),
  dropoff_lng: doublePrecision('dropoff_lng'),
  captain_phone: text('captain_phone'),
  customer_proposed_fare: doublePrecision('customer_proposed_fare'),
  final_fare: doublePrecision('final_fare'),
  fare_updated_by: text('fare_updated_by'),
  preferred_captain_id: text('preferred_captain_id'),
  preferred_captain_name: text('preferred_captain_name'),
  customer_id: text('customer_id'),
  waypoint_address: text('waypoint_address'),
  waypoint_lat: doublePrecision('waypoint_lat'),
  waypoint_lng: doublePrecision('waypoint_lng'),
  stops_json: text('stops_json'),
  duration_min: doublePrecision('duration_min').notNull().default(0),
  route_polyline_json: text('route_polyline_json'),
  routing_source: text('routing_source').notNull().default('osrm_live'),
  payment_method: text('payment_method').notNull().default('cash'),
  payment_status: text('payment_status').notNull().default('pending'),
  fare_snapshot_id: text('fare_snapshot_id'),
  commission_rate: doublePrecision('commission_rate').notNull().default(12),
  commission_amount: doublePrecision('commission_amount').notNull().default(0),
  driver_net_earnings: doublePrecision('driver_net_earnings').notNull().default(0),
  waiting_minutes: doublePrecision('waiting_minutes').notNull().default(0),
  waiting_fee: doublePrecision('waiting_fee').notNull().default(0),
  extra_fees: doublePrecision('extra_fees').notNull().default(0),
  tax_amount: doublePrecision('tax_amount').notNull().default(0),
  cancellation_fee: doublePrecision('cancellation_fee').notNull().default(0),
  cancelled_by: text('cancelled_by'),
  cancellation_reason: text('cancellation_reason'),
  start_otp_hash: text('start_otp_hash'),
  start_otp_plain_masked: text('start_otp_plain_masked'),
  start_otp_verified_at: text('start_otp_verified_at'),
  start_otp_attempts: integer('start_otp_attempts').notNull().default(0),
  accepted_at: text('accepted_at'),
  arrived_at: text('arrived_at'),
  started_at: text('started_at'),
  completed_at: text('completed_at'),
  cancelled_at: text('cancelled_at'),
  dispatch_radius_km: doublePrecision('dispatch_radius_km').notNull().default(2.0),
  dispatch_attempts: integer('dispatch_attempts').notNull().default(0),
  dispatch_expires_at: text('dispatch_expires_at'),
  share_token: text('share_token'),
});

export const tripChatMessages = pgTable('trip_chat_messages', {
  id: text('id').primaryKey(),
  trip_id: text('trip_id').notNull(),
  sender_role: text('sender_role').notNull(),
  sender_name: text('sender_name').notNull(),
  message_text: text('message_text').notNull().default(''),
  image_url: text('image_url'),
  created_at: text('created_at').notNull().default(''),
});

export const deliveries = pgTable('deliveries', {
  id: text('id').primaryKey(),
  delivery_number: text('delivery_number').notNull(),
  sender_name: text('sender_name').notNull(),
  sender_phone: text('sender_phone').notNull(),
  receiver_phone: text('receiver_phone').notNull(),
  pickup_address: text('pickup_address').notNull(),
  dropoff_address: text('dropoff_address').notNull(),
  item_category: text('item_category').notNull(),
  size_tier: text('size_tier').notNull().default('small'),
  required_vehicle_type: text('required_vehicle_type').notNull().default('moto'),
  delivery_fee: doublePrecision('delivery_fee').notNull(),
  delivery_otp: text('delivery_otp').notNull(),
  captain_id: text('captain_id'),
  captain_name: text('captain_name'),
  status: text('status').notNull().default('pending'),
  created_at: text('created_at').notNull().default(''),
  preferred_captain_id: text('preferred_captain_id'),
  preferred_captain_name: text('preferred_captain_name'),
  customer_id: text('customer_id'),
});

export const marketListings = pgTable('market_listings', {
  id: text('id').primaryKey(),
  seller_name: text('seller_name').notNull(),
  seller_phone: text('seller_phone').notNull(),
  category_ar: text('category_ar').notNull(),
  title: text('title').notNull(),
  description: text('description').notNull(),
  image_url: text('image_url').notNull().default(''),
  condition: text('condition').notNull(),
  price: doublePrecision('price').notNull(),
  quantity: integer('quantity').notNull().default(1),
  zone_name: text('zone_name').notNull(),
  is_negotiable: integer('is_negotiable').notNull().default(1),
  moderation_status: text('moderation_status').notNull().default('pending'),
  reports_count: integer('reports_count').notNull().default(0),
  escrow_held_amount: doublePrecision('escrow_held_amount').notNull().default(0),
  created_at: text('created_at').notNull().default(''),
  seller_id: text('seller_id'),
});

// 5. Financial, Support, Notifications, OTP & Audit Tables
export const wallets = pgTable('wallets', {
  id: text('id').primaryKey(),
  user_id: text('user_id').notNull(),
  owner_name: text('owner_name').notNull(),
  owner_type: text('owner_type').notNull(),
  available_balance: doublePrecision('available_balance').notNull().default(0),
  pending_balance: doublePrecision('pending_balance').notNull().default(0),
  is_frozen: integer('is_frozen').notNull().default(0),
});

export const ledgerEntries = pgTable('ledger_entries', {
  id: text('id').primaryKey(),
  transaction_group_id: text('transaction_group_id').notNull(),
  account_code: text('account_code').notNull(),
  account_type: text('account_type').notNull(),
  debit: doublePrecision('debit').notNull().default(0),
  credit: doublePrecision('credit').notNull().default(0),
  reference_type: text('reference_type').notNull(),
  reference_id: text('reference_id').notNull(),
  description_ar: text('description_ar').notNull(),
  idempotency_key: text('idempotency_key').notNull(),
  created_at: text('created_at').notNull().default(''),
});

export const settlements = pgTable('settlements', {
  id: text('id').primaryKey(),
  beneficiary_name: text('beneficiary_name').notNull(),
  beneficiary_type: text('beneficiary_type').notNull(),
  gross_earnings: doublePrecision('gross_earnings').notNull(),
  deducted_commissions: doublePrecision('deducted_commissions').notNull(),
  net_payout: doublePrecision('net_payout').notNull(),
  payout_method: text('payout_method').notNull(),
  status: text('status').notNull().default('requested'),
  created_at: text('created_at').notNull().default(''),
});

export const posInvoices = pgTable('pos_invoices', {
  id: text('id').primaryKey(),
  invoice_number: text('invoice_number').notNull(),
  captain_id: text('captain_id').notNull(),
  captain_name: text('captain_name').notNull(),
  order_id: text('order_id'),
  customer_name: text('customer_name').notNull().default('عميل مباشر'),
  customer_phone: text('customer_phone').notNull().default(''),
  items_json: text('items_json').notNull(),
  subtotal: doublePrecision('subtotal').notNull().default(0),
  delivery_fee: doublePrecision('delivery_fee').notNull().default(0),
  discount_amount: doublePrecision('discount_amount').notNull().default(0),
  total_amount: doublePrecision('total_amount').notNull().default(0),
  payment_method: text('payment_method').notNull().default('cash'),
  printed_via: text('printed_via').notNull().default('bluetooth'),
  created_at: text('created_at').notNull().default(''),
});

export const complaints = pgTable('complaints', {
  id: text('id').primaryKey(),
  ticket_number: text('ticket_number').notNull(),
  complainant_name: text('complainant_name').notNull(),
  service_type: text('service_type').notNull(),
  category: text('category').notNull(),
  description: text('description').notNull(),
  status: text('status').notNull().default('open'),
  resolution_notes: text('resolution_notes'),
  created_at: text('created_at').notNull().default(''),
});

export const supportTickets = pgTable('support_tickets', {
  id: text('id').primaryKey(),
  ticket_number: text('ticket_number').notNull(),
  customer_id: text('customer_id'),
  customer_name: text('customer_name').notNull(),
  customer_phone: text('customer_phone'),
  customer_email: text('customer_email'),
  subject: text('subject').notNull(),
  category: text('category').notNull().default('general'),
  status: text('status').notNull().default('open'),
  last_message_at: text('last_message_at').notNull().default(''),
  created_at: text('created_at').notNull().default(''),
});

export const supportMessages = pgTable('support_messages', {
  id: text('id').primaryKey(),
  ticket_id: text('ticket_id').notNull(),
  sender_role: text('sender_role').notNull(),
  sender_name: text('sender_name').notNull(),
  message_text: text('message_text').notNull(),
  created_at: text('created_at').notNull().default(''),
});

export const notifications = pgTable('notifications', {
  id: text('id').primaryKey(),
  target_app: text('target_app').notNull(),
  target_zone: text('target_zone').notNull().default('all'),
  recipient_id: text('recipient_id'),
  category: text('category').notNull().default('operational'),
  title_ar: text('title_ar').notNull(),
  body_ar: text('body_ar').notNull(),
  deep_link: text('deep_link').notNull().default('home'),
  fcm_topic: text('fcm_topic').notNull().default('otlobha_all'),
  audience_count: integer('audience_count').notNull().default(0),
  is_read: integer('is_read').notNull().default(0),
  sent_by: text('sent_by').notNull().default('Super Admin'),
  created_at: text('created_at').notNull().default(''),
});

export const auditLogs = pgTable('audit_logs', {
  id: text('id').primaryKey(),
  actor_name: text('actor_name').notNull(),
  actor_role: text('actor_role').notNull(),
  action: text('action').notNull(),
  entity_type: text('entity_type').notNull(),
  entity_id: text('entity_id').notNull(),
  reason: text('reason'),
  details: text('details').notNull(),
  created_at: text('created_at').notNull().default(''),
});

export const emailOtpCodes = pgTable('email_otp_codes', {
  id: text('id').primaryKey(),
  email: text('email').notNull(),
  role: text('role').notNull(),
  code_hash: text('code_hash').notNull(),
  attempts: integer('attempts').notNull().default(0),
  is_used: integer('is_used').notNull().default(0),
  expires_at: text('expires_at').notNull(),
  created_at: text('created_at').notNull().default(''),
});

export const emailActionTokens = pgTable('email_action_tokens', {
  id: text('id').primaryKey(),
  customer_id: text('customer_id'),
  email: text('email').notNull(),
  action_type: text('action_type').notNull(),
  token_hash: text('token_hash').notNull(),
  is_used: integer('is_used').notNull().default(0),
  expires_at: text('expires_at').notNull(),
  created_at: text('created_at').notNull().default(''),
});

// 6. Platform Main Categories & Storefront Taxonomy Links
export const platformMainCategories = pgTable(
  'platform_main_categories',
  {
    id: text('id').primaryKey(),
    slug: text('slug').notNull(),
    name_ar: text('name_ar').notNull(),
    name_en: text('name_en').default(''),
    description_ar: text('description_ar').default(''),
    icon_key: text('icon_key').default('general'),
    image_url: text('image_url').default(''),
    accent_color: text('accent_color').default('#A92224'),
    sort_order: integer('sort_order').notNull().default(0),
    is_active: integer('is_active').notNull().default(1),
    is_general: integer('is_general').notNull().default(0),
    created_at: text('created_at').notNull().default(''),
    updated_at: text('updated_at').notNull().default(''),
  },
  (table) => [index('pg_idx_platform_main_categories_sort').on(table.sort_order, table.is_active)]
);

export const mainCategoryMerchantLinks = pgTable(
  'main_category_merchant_links',
  {
    id: text('id').primaryKey(),
    main_category_id: text('main_category_id').notNull(),
    merchant_id: text('merchant_id').notNull(),
    include_all_categories: integer('include_all_categories').notNull().default(1),
    sort_order: integer('sort_order').notNull().default(0),
    created_at: text('created_at').notNull().default(''),
  },
  (table) => [
    index('pg_idx_mc_merchant_links_mc').on(table.main_category_id),
    index('pg_idx_mc_merchant_links_mer').on(table.merchant_id),
  ]
);

export const mainCategoryInternalLinks = pgTable(
  'main_category_internal_links',
  {
    id: text('id').primaryKey(),
    main_category_id: text('main_category_id').notNull(),
    merchant_id: text('merchant_id').notNull().default(''),
    internal_category_id: text('internal_category_id').notNull(),
    include_descendants: integer('include_descendants').notNull().default(1),
    link_type: text('link_type').notNull().default('include'),
    created_at: text('created_at').notNull().default(''),
  },
  (table) => [
    index('pg_idx_mc_internal_links_mc').on(table.main_category_id),
    index('pg_idx_mc_internal_links_cat').on(table.internal_category_id),
  ]
);

export const mainCategoryProductLinks = pgTable(
  'main_category_product_links',
  {
    id: text('id').primaryKey(),
    main_category_id: text('main_category_id').notNull(),
    product_id: text('product_id').notNull(),
    created_at: text('created_at').notNull().default(''),
  },
  (table) => [
    index('pg_idx_mc_product_links_mc').on(table.main_category_id),
    index('pg_idx_mc_product_links_prod').on(table.product_id),
  ]
);

// 7. Recipes & Shoppable Ingredients
export const recipes = pgTable('recipes', {
  id: text('id').primaryKey(),
  title_ar: text('title_ar').notNull(),
  description_ar: text('description_ar').notNull().default(''),
  source_name: text('source_name').notNull().default('مطبخ اطلبها'),
  category_ar: text('category_ar').notNull().default('وجبات رئيسية'),
  image_url: text('image_url').notNull().default(''),
  video_url: text('video_url').notNull().default(''),
  prep_time_minutes: integer('prep_time_minutes').notNull().default(30),
  servings: integer('servings').notNull().default(4),
  difficulty_ar: text('difficulty_ar').notNull().default('متوسط'),
  is_active: integer('is_active').notNull().default(1),
  sort_order: integer('sort_order').notNull().default(0),
  created_by: text('created_by').default(''),
  created_at: text('created_at').notNull().default(''),
  updated_at: text('updated_at').notNull().default(''),
});

export const recipeIngredientGroups = pgTable('recipe_ingredient_groups', {
  id: text('id').primaryKey(),
  recipe_id: text('recipe_id').notNull(),
  title_ar: text('title_ar').notNull(),
  sort_order: integer('sort_order').notNull().default(0),
});

export const recipeIngredients = pgTable('recipe_ingredients', {
  id: text('id').primaryKey(),
  recipe_id: text('recipe_id').notNull(),
  group_id: text('group_id').notNull(),
  name_ar: text('name_ar').notNull(),
  quantity: doublePrecision('quantity').notNull().default(1),
  unit_ar: text('unit_ar').notNull().default('عبوة'),
  notes_ar: text('notes_ar').notNull().default(''),
  is_optional: integer('is_optional').notNull().default(0),
  sort_order: integer('sort_order').notNull().default(0),
});

export const recipeIngredientProducts = pgTable('recipe_ingredient_products', {
  id: text('id').primaryKey(),
  ingredient_id: text('ingredient_id').notNull(),
  product_id: text('product_id').notNull(),
  is_recommended: integer('is_recommended').notNull().default(0),
  is_alternative: integer('is_alternative').notNull().default(0),
  default_qty: doublePrecision('default_qty').notNull().default(1),
  sort_order: integer('sort_order').notNull().default(0),
});

export const recipeSteps = pgTable('recipe_steps', {
  id: text('id').primaryKey(),
  recipe_id: text('recipe_id').notNull(),
  step_number: integer('step_number').notNull(),
  title_ar: text('title_ar').notNull().default(''),
  instruction_ar: text('instruction_ar').notNull(),
  timer_seconds: integer('timer_seconds').notNull().default(0),
  tip_ar: text('tip_ar').notNull().default(''),
});

// 8. Store Follows, Reviews & Moderation
export const storeReviewSettings = pgTable('store_review_settings', {
  id: text('id').primaryKey(),
  edit_window_hours: integer('edit_window_hours').notNull().default(72),
  notification_cooldown_minutes: integer('notification_cooldown_minutes').notNull().default(120),
  max_daily_store_notifications: integer('max_daily_store_notifications').notNull().default(3),
  updated_at: text('updated_at').notNull().default(''),
});

export const storeFollows = pgTable(
  'store_follows',
  {
    id: text('id').primaryKey(),
    customer_id: text('customer_id').notNull(),
    merchant_id: text('merchant_id').notNull(),
    notify_new_offers: integer('notify_new_offers').notNull().default(1),
    notify_discounts: integer('notify_discounts').notNull().default(1),
    notify_new_products: integer('notify_new_products').notNull().default(1),
    notify_back_in_stock: integer('notify_back_in_stock').notNull().default(1),
    created_at: text('created_at').notNull().default(''),
  },
  (table) => [index('pg_idx_store_follows_customer').on(table.customer_id, table.merchant_id)]
);

export const storeNotificationThrottle = pgTable('store_notification_throttle', {
  id: text('id').primaryKey(),
  merchant_id: text('merchant_id').notNull(),
  customer_id: text('customer_id').notNull(),
  event_type: text('event_type').notNull(),
  ref_id: text('ref_id'),
  sent_at: text('sent_at').notNull().default(''),
});

export const storeReviews = pgTable(
  'store_reviews',
  {
    id: text('id').primaryKey(),
    merchant_id: text('merchant_id').notNull(),
    customer_id: text('customer_id').notNull(),
    order_id: text('order_id').notNull(),
    customer_name_display: text('customer_name_display').notNull(),
    rating: integer('rating').notNull(),
    comment: text('comment').notNull().default(''),
    status: text('status').notNull().default('visible'),
    hidden_reason: text('hidden_reason'),
    moderated_by: text('moderated_by'),
    moderated_at: text('moderated_at'),
    editable_until: text('editable_until'),
    created_at: text('created_at').notNull().default(''),
    updated_at: text('updated_at').notNull().default(''),
  },
  (table) => [index('pg_idx_store_reviews_merchant').on(table.merchant_id, table.status)]
);

export const productReviews = pgTable(
  'product_reviews',
  {
    id: text('id').primaryKey(),
    product_id: text('product_id').notNull(),
    merchant_id: text('merchant_id').notNull(),
    customer_id: text('customer_id').notNull(),
    order_id: text('order_id').notNull(),
    customer_name_display: text('customer_name_display').notNull(),
    rating: integer('rating').notNull(),
    comment: text('comment').notNull().default(''),
    image_urls_json: text('image_urls_json').notNull().default('[]'),
    status: text('status').notNull().default('visible'),
    hidden_reason: text('hidden_reason'),
    moderated_by: text('moderated_by'),
    moderated_at: text('moderated_at'),
    editable_until: text('editable_until'),
    created_at: text('created_at').notNull().default(''),
    updated_at: text('updated_at').notNull().default(''),
  },
  (table) => [index('pg_idx_product_reviews_product').on(table.product_id, table.status)]
);

export const reviewReports = pgTable('review_reports', {
  id: text('id').primaryKey(),
  review_type: text('review_type').notNull(),
  review_id: text('review_id').notNull(),
  merchant_id: text('merchant_id').notNull(),
  reporter_id: text('reporter_id').notNull(),
  reporter_role: text('reporter_role').notNull(),
  reason: text('reason').notNull(),
  details: text('details').notNull().default(''),
  status: text('status').notNull().default('open'),
  resolved_by: text('resolved_by'),
  resolved_at: text('resolved_at'),
  created_at: text('created_at').notNull().default(''),
});

// 9. Merchant Onboarding & Staff Accounts
export const merchantOnboardingApplications = pgTable('merchant_onboarding_applications', {
  id: text('id').primaryKey(),
  application_number: text('application_number').notNull(),
  applicant_secret_hash: text('applicant_secret_hash').notNull(),
  status: text('status').notNull().default('draft'),
  activity_category: text('activity_category').notNull().default('store'),
  merchant_type: text('merchant_type').notNull().default('supermarket'),
  custom_activity_label: text('custom_activity_label').default(''),
  business_name_ar: text('business_name_ar').default(''),
  business_name_en: text('business_name_en').default(''),
  branch_name: text('branch_name').default(''),
  zone_name: text('zone_name').default(''),
  address_detail: text('address_detail').default(''),
  lat: doublePrecision('lat'),
  lng: doublePrecision('lng'),
  working_hours: text('working_hours').default(''),
  description_ar: text('description_ar').default(''),
  owner_name: text('owner_name').default(''),
  owner_national_id: text('owner_national_id').default(''),
  phone: text('phone').default(''),
  whatsapp_phone: text('whatsapp_phone').default(''),
  email: text('email').default(''),
  password_hash: text('password_hash').default(''),
  commercial_reg_no: text('commercial_reg_no').default(''),
  tax_card_no: text('tax_card_no').default(''),
  payout_method: text('payout_method').default('vodafone_cash'),
  payout_account: text('payout_account').default(''),
  supports_free_order: integer('supports_free_order').default(1),
  activity_details_json: text('activity_details_json').default('{}'),
  terms_accepted: integer('terms_accepted').default(0),
  logo_image_url: text('logo_image_url').default(''),
  cover_image_url: text('cover_image_url').default(''),
  review_note: text('review_note').default(''),
  requested_changes_json: text('requested_changes_json').default('[]'),
  rejection_reason: text('rejection_reason').default(''),
  reviewed_by: text('reviewed_by').default(''),
  reviewed_at: text('reviewed_at'),
  linked_merchant_id: text('linked_merchant_id'),
  existing_match_merchant_id: text('existing_match_merchant_id'),
  submitted_at: text('submitted_at'),
  activated_at: text('activated_at'),
  created_at: text('created_at').notNull().default(''),
  updated_at: text('updated_at').notNull().default(''),
});

export const merchantBrandingMedia = pgTable('merchant_branding_media', {
  id: text('id').primaryKey(),
  mime_type: text('mime_type').notNull().default('image/jpeg'),
  data_url: text('data_url').notNull(),
  created_at: text('created_at').notNull().default(''),
});

export const serviceProviderMedia = pgTable('service_provider_media', {
  id: text('id').primaryKey(),
  mime_type: text('mime_type').notNull().default('image/jpeg'),
  data_url: text('data_url').notNull(),
  byte_size: integer('byte_size').notNull().default(0),
  created_at: text('created_at').notNull().default(''),
});

export const merchantOnboardingDocuments = pgTable('merchant_onboarding_documents', {
  id: text('id').primaryKey(),
  application_id: text('application_id').notNull(),
  doc_type: text('doc_type').notNull(),
  doc_label_ar: text('doc_label_ar').notNull().default(''),
  file_name: text('file_name').notNull().default(''),
  mime_type: text('mime_type').notNull().default('image/jpeg'),
  file_size: integer('file_size').notNull().default(0),
  data_url: text('data_url').notNull(),
  uploaded_at: text('uploaded_at').notNull().default(''),
});

export const merchantOnboardingHistory = pgTable('merchant_onboarding_history', {
  id: text('id').primaryKey(),
  application_id: text('application_id').notNull(),
  from_status: text('from_status').default(''),
  to_status: text('to_status').notNull(),
  actor_name: text('actor_name').notNull().default(''),
  actor_role: text('actor_role').notNull().default(''),
  note: text('note').default(''),
  created_at: text('created_at').notNull().default(''),
});

export const merchantStaffMembers = pgTable(
  'merchant_staff_members',
  {
    id: text('id').primaryKey(),
    merchant_id: text('merchant_id').notNull(),
    full_name: text('full_name').notNull(),
    email: text('email').notNull().default(''),
    phone: text('phone').notNull().default(''),
    password_hash: text('password_hash').default(''),
    staff_role: text('staff_role').notNull().default('orders_staff'),
    permissions_json: text('permissions_json').notNull().default('[]'),
    is_active: integer('is_active').notNull().default(1),
    created_by: text('created_by').default(''),
    created_at: text('created_at').notNull().default(''),
    updated_at: text('updated_at').notNull().default(''),
  },
  (table) => [index('pg_idx_merchant_staff_merchant').on(table.merchant_id)]
);

// 10. Ride-Hailing Engine & Driver Earnings
export const rideVehicleTypes = pgTable('ride_vehicle_types', {
  code: text('code').primaryKey(),
  name_ar: text('name_ar').notNull(),
  name_en: text('name_en').notNull(),
  description_ar: text('description_ar').notNull().default(''),
  icon_key: text('icon_key').notNull().default('car'),
  image_url: text('image_url').notNull().default(''),
  max_passengers: integer('max_passengers').notNull().default(4),
  required_docs_json: text('required_docs_json').notNull().default('[]'),
  routing_profile: text('routing_profile').notNull().default('car'),
  is_active: integer('is_active').notNull().default(1),
  available_zones_json: text('available_zones_json').notNull().default('["all"]'),
  sort_order: integer('sort_order').notNull().default(1),
  updated_at: text('updated_at').notNull().default(''),
});

export const rideFareSettings = pgTable('ride_fare_settings', {
  id: text('id').primaryKey(),
  vehicle_type: text('vehicle_type').notNull(),
  base_fare: doublePrecision('base_fare').notNull().default(10),
  per_km_rate: doublePrecision('per_km_rate').notNull().default(4),
  per_min_rate: doublePrecision('per_min_rate').notNull().default(0.5),
  min_fare: doublePrecision('min_fare').notNull().default(15),
  waiting_grace_min: integer('waiting_grace_min').notNull().default(3),
  waiting_per_min_rate: doublePrecision('waiting_per_min_rate').notNull().default(1),
  cancellation_fee: doublePrecision('cancellation_fee').notNull().default(5),
  commission_rate: doublePrecision('commission_rate').notNull().default(12),
  tax_rate: doublePrecision('tax_rate').notNull().default(0),
  extra_fee: doublePrecision('extra_fee').notNull().default(0),
  extra_fee_label_ar: text('extra_fee_label_ar').notNull().default(''),
  peak_multiplier: doublePrecision('peak_multiplier').notNull().default(1.0),
  is_active: integer('is_active').notNull().default(1),
  updated_by: text('updated_by').notNull().default('النظام'),
  updated_at: text('updated_at').notNull().default(''),
});

export const rideFareHistory = pgTable('ride_fare_history', {
  id: text('id').primaryKey(),
  vehicle_type: text('vehicle_type').notNull(),
  previous_json: text('previous_json').notNull().default('{}'),
  new_json: text('new_json').notNull().default('{}'),
  changed_by_id: text('changed_by_id'),
  changed_by_name: text('changed_by_name').notNull(),
  reason: text('reason').notNull().default(''),
  created_at: text('created_at').notNull().default(''),
});

export const rideFareSnapshots = pgTable('ride_fare_snapshots', {
  id: text('id').primaryKey(),
  trip_id: text('trip_id').notNull(),
  vehicle_type: text('vehicle_type').notNull(),
  distance_km: doublePrecision('distance_km').notNull(),
  duration_min: doublePrecision('duration_min').notNull(),
  base_fare: doublePrecision('base_fare').notNull(),
  distance_cost: doublePrecision('distance_cost').notNull(),
  duration_cost: doublePrecision('duration_cost').notNull(),
  waiting_fee: doublePrecision('waiting_fee').notNull().default(0),
  extra_fees: doublePrecision('extra_fees').notNull().default(0),
  tax_amount: doublePrecision('tax_amount').notNull().default(0),
  min_fare_applied: integer('min_fare_applied').notNull().default(0),
  total_estimated_fare: doublePrecision('total_estimated_fare').notNull(),
  commission_rate: doublePrecision('commission_rate').notNull(),
  settings_json: text('settings_json').notNull(),
  created_at: text('created_at').notNull().default(''),
});

export const rideOffers = pgTable('ride_offers', {
  id: text('id').primaryKey(),
  trip_id: text('trip_id').notNull(),
  captain_id: text('captain_id').notNull(),
  attempt_number: integer('attempt_number').notNull().default(1),
  distance_to_pickup_km: doublePrecision('distance_to_pickup_km').notNull().default(0),
  eta_to_pickup_min: integer('eta_to_pickup_min').notNull().default(3),
  radius_km: doublePrecision('radius_km').notNull().default(2.0),
  status: text('status').notNull().default('pending'),
  offered_at: text('offered_at').notNull().default(''),
  expires_at: text('expires_at').notNull(),
  responded_at: text('responded_at'),
});

export const rideLocationLogs = pgTable('ride_location_logs', {
  id: text('id').primaryKey(),
  trip_id: text('trip_id'),
  captain_id: text('captain_id').notNull(),
  lat: doublePrecision('lat').notNull(),
  lng: doublePrecision('lng').notNull(),
  heading: doublePrecision('heading').default(0),
  speed_kmh: doublePrecision('speed_kmh').default(0),
  created_at: text('created_at').notNull().default(''),
  expires_at: text('expires_at').notNull().default(''),
});

export const rideStatusHistory = pgTable('ride_status_history', {
  id: text('id').primaryKey(),
  trip_id: text('trip_id').notNull(),
  from_status: text('from_status'),
  to_status: text('to_status').notNull(),
  actor_role: text('actor_role').notNull(),
  actor_id: text('actor_id'),
  actor_name: text('actor_name').notNull(),
  note: text('note').notNull().default(''),
  lat: doublePrecision('lat'),
  lng: doublePrecision('lng'),
  created_at: text('created_at').notNull().default(''),
});

export const rideDisputes = pgTable('ride_disputes', {
  id: text('id').primaryKey(),
  trip_id: text('trip_id').notNull(),
  trip_number: text('trip_number').notNull().default(''),
  reporter_role: text('reporter_role').notNull(),
  reporter_id: text('reporter_id'),
  reporter_name: text('reporter_name').notNull(),
  category: text('category').notNull().default('other'),
  description: text('description').notNull(),
  status: text('status').notNull().default('open'),
  admin_decision: text('admin_decision').notNull().default(''),
  resolved_by: text('resolved_by'),
  created_at: text('created_at').notNull().default(''),
  updated_at: text('updated_at').notNull().default(''),
});

export const driverEarningsLedger = pgTable('driver_earnings_ledger', {
  id: text('id').primaryKey(),
  trip_id: text('trip_id').notNull(),
  captain_id: text('captain_id').notNull(),
  gross_fare: doublePrecision('gross_fare').notNull(),
  commission_rate: doublePrecision('commission_rate').notNull(),
  commission_amount: doublePrecision('commission_amount').notNull(),
  tax_amount: doublePrecision('tax_amount').notNull().default(0),
  net_driver_amount: doublePrecision('net_driver_amount').notNull(),
  payment_method: text('payment_method').notNull().default('cash'),
  settlement_status: text('settlement_status').notNull().default('unsettled'),
  created_at: text('created_at').notNull().default(''),
});

// 11. Google Play Account Deletion Requests & Audit
export const accountDeletionRequests = pgTable(
  'account_deletion_requests',
  {
    id: text('id').primaryKey(),
    reference_code: text('reference_code').notNull(),
    account_type: text('account_type').notNull(),
    user_id: text('user_id'),
    identifier_masked: text('identifier_masked').notNull(),
    reason: text('reason'),
    source: text('source').notNull(),
    status: text('status').notNull().default('completed'),
    verification_code_hash: text('verification_code_hash'),
    code_attempts: integer('code_attempts').notNull().default(0),
    expires_at: text('expires_at'),
    requested_at: text('requested_at').notNull().default(''),
    completed_at: text('completed_at'),
    ip_address: text('ip_address'),
    summary_json: text('summary_json'),
  },
  (table) => [index('pg_idx_account_deletion_ref').on(table.reference_code)]
);

// 12. API Idempotency Keys (prevent duplicate orders/bookings/financial mutations)
export const apiIdempotencyKeys = pgTable(
  'api_idempotency_keys',
  {
    idempotency_key: text('idempotency_key').notNull(),
    scope: text('scope').notNull(),
    actor_id: text('actor_id'),
    status_code: integer('status_code').notNull().default(201),
    response_json: text('response_json').notNull(),
    created_at: text('created_at').notNull().default(''),
    expires_at: text('expires_at').notNull().default(''),
  },
  (table) => [
    primaryKey({ columns: [table.idempotency_key, table.scope] }),
    index('pg_idx_api_idempotency_expires').on(table.expires_at),
  ]
);

// 13. Intercity Travel Trips & Seat Bookings («حجز للسفر»)
export const travelTrips = pgTable(
  'travel_trips',
  {
    id: text('id').primaryKey(),
    captain_id: text('captain_id').notNull(),
    travel_type: text('travel_type').notNull().default('public'),
    from_city: text('from_city').notNull(),
    to_city: text('to_city').notNull(),
    pickup_location: text('pickup_location').notNull().default(''),
    departure_time: text('departure_time').notNull(),
    departure_at: text('departure_at'),
    price: doublePrecision('price').notNull(),
    available_seats: integer('available_seats').notNull().default(4),
    total_seats: integer('total_seats').notNull().default(4),
    car_model: text('car_model').notNull().default(''),
    notes: text('notes').notNull().default(''),
    status: text('status').notNull().default('active'),
    ended_reason: text('ended_reason').notNull().default(''),
    created_at: text('created_at').notNull().default(''),
  },
  (table) => [
    index('pg_idx_travel_trips_type_status').on(table.travel_type, table.status),
    index('pg_idx_travel_trips_departure_at').on(table.departure_at),
  ]
);

export const travelBookings = pgTable(
  'travel_bookings',
  {
    id: text('id').primaryKey(),
    ticket_number: text('ticket_number').notNull().default(''),
    travel_trip_id: text('travel_trip_id').notNull(),
    customer_id: text('customer_id').notNull(),
    customer_name: text('customer_name').notNull().default(''),
    customer_phone: text('customer_phone').notNull().default(''),
    seats_booked: integer('seats_booked').notNull().default(1),
    total_price: doublePrecision('total_price').notNull(),
    commission_rate: doublePrecision('commission_rate').notNull().default(10),
    commission_amount: doublePrecision('commission_amount').notNull().default(0),
    captain_net_amount: doublePrecision('captain_net_amount').notNull().default(0),
    payment_method: text('payment_method').notNull().default('cash'),
    payment_status: text('payment_status').notNull().default('pending'),
    payment_proof_image_url: text('payment_proof_image_url').notNull().default(''),
    status: text('status').notNull().default('confirmed'),
    cancelled_by: text('cancelled_by').notNull().default(''),
    cancel_reason: text('cancel_reason').notNull().default(''),
    cancelled_at: text('cancelled_at'),
    created_at: text('created_at').notNull().default(''),
  },
  (table) => [
    index('pg_idx_travel_bookings_customer').on(table.customer_id),
    index('pg_idx_travel_bookings_trip').on(table.travel_trip_id),
  ]
);

// 14. Otlobha Rewards System («افتحها من اطلبها») — Full Cloud SQL Persistence
export const rewardsSettings = pgTable('rewards_settings', {
  id: text('id').primaryKey(),
  is_enabled: integer('is_enabled').notNull().default(1),
  system_name_ar: text('system_name_ar').notNull().default('افتحها من اطلبها'),
  system_name_en: text('system_name_en').notNull().default('Open It by Otlobha'),
  description_ar: text('description_ar').notNull().default(''),
  hero_image_url: text('hero_image_url').notNull().default(''),
  chest_default_image_url: text('chest_default_image_url').notNull().default(''),
  primary_color: text('primary_color').notNull().default('#A92224'),
  accent_color: text('accent_color').notNull().default('#D97706'),
  show_on_home: integer('show_on_home').notNull().default(1),
  notifications_enabled: integer('notifications_enabled').notNull().default(1),
  sound_effects_enabled: integer('sound_effects_enabled').notNull().default(1),
  animations_enabled: integer('animations_enabled').notNull().default(1),
  starts_at: text('starts_at'),
  ends_at: text('ends_at'),
  keys_per_completed_order: integer('keys_per_completed_order').notNull().default(1),
  bonus_order_threshold: doublePrecision('bonus_order_threshold').notNull().default(200),
  bonus_keys_on_threshold: integer('bonus_keys_on_threshold').notNull().default(1),
  max_keys_per_customer: integer('max_keys_per_customer').notNull().default(100),
  extra_key_rules_json: text('extra_key_rules_json').notNull().default('{}'),
  updated_at: text('updated_at').notNull().default(''),
});

export const rewardCampaigns = pgTable('reward_campaigns', {
  id: text('id').primaryKey(),
  code: text('code').notNull(),
  title_ar: text('title_ar').notNull(),
  description_ar: text('description_ar').notNull().default(''),
  campaign_type: text('campaign_type').notNull().default('general'),
  image_url: text('image_url').notNull().default(''),
  is_active: integer('is_active').notNull().default(1),
  starts_at: text('starts_at'),
  ends_at: text('ends_at'),
  budget_limit: doublePrecision('budget_limit').notNull().default(0),
  spent_budget: doublePrecision('spent_budget').notNull().default(0),
  bonus_keys_per_order: integer('bonus_keys_per_order').notNull().default(0),
  min_order_for_bonus_keys: doublePrecision('min_order_for_bonus_keys').notNull().default(0),
  target_audience: text('target_audience').notNull().default('all'),
  target_min_orders: integer('target_min_orders').notNull().default(0),
  target_inactive_days: integer('target_inactive_days').notNull().default(0),
  max_participants: integer('max_participants').notNull().default(0),
  created_at: text('created_at').notNull().default(''),
  updated_at: text('updated_at').notNull().default(''),
});

export const rewardBoxes = pgTable('reward_boxes', {
  id: text('id').primaryKey(),
  campaign_id: text('campaign_id'),
  name_ar: text('name_ar').notNull(),
  description_ar: text('description_ar').notNull().default(''),
  design_theme: text('design_theme').notNull().default('crimson_gold'),
  image_url: text('image_url').notNull().default(''),
  required_keys: integer('required_keys').notNull().default(3),
  max_opens_per_customer: integer('max_opens_per_customer').notNull().default(0),
  eligibility_min_orders: integer('eligibility_min_orders').notNull().default(0),
  target_audience: text('target_audience').notNull().default('all'),
  starts_at: text('starts_at'),
  ends_at: text('ends_at'),
  sort_order: integer('sort_order').notNull().default(0),
  is_active: integer('is_active').notNull().default(1),
  total_opens: integer('total_opens').notNull().default(0),
  created_at: text('created_at').notNull().default(''),
  updated_at: text('updated_at').notNull().default(''),
});

export const rewardPrizes = pgTable('reward_prizes', {
  id: text('id').primaryKey(),
  campaign_id: text('campaign_id'),
  name_ar: text('name_ar').notNull(),
  description_ar: text('description_ar').notNull().default(''),
  image_url: text('image_url').notNull().default(''),
  reward_type: text('reward_type').notNull(),
  value_type: text('value_type').notNull().default('fixed'),
  discount_value: doublePrecision('discount_value').notNull().default(0),
  max_discount_cap: doublePrecision('max_discount_cap').notNull().default(0),
  merchant_id: text('merchant_id'),
  product_id: text('product_id'),
  category_id: text('category_id'),
  gift_item_name_ar: text('gift_item_name_ar').notNull().default(''),
  upgrade_label_ar: text('upgrade_label_ar').notNull().default(''),
  service_key: text('service_key').notNull().default(''),
  total_quantity: integer('total_quantity').notNull().default(0),
  issued_count: integer('issued_count').notNull().default(0),
  used_count: integer('used_count').notNull().default(0),
  budget_limit: doublePrecision('budget_limit').notNull().default(0),
  spent_budget: doublePrecision('spent_budget').notNull().default(0),
  min_order_amount: doublePrecision('min_order_amount').notNull().default(0),
  valid_from: text('valid_from'),
  valid_until: text('valid_until'),
  validity_days: integer('validity_days').notNull().default(14),
  max_uses_per_customer: integer('max_uses_per_customer').notNull().default(1),
  allow_stacking_with_coupons: integer('allow_stacking_with_coupons').notNull().default(0),
  target_audience: text('target_audience').notNull().default('all'),
  auto_apply: integer('auto_apply').notNull().default(0),
  requires_admin_approval: integer('requires_admin_approval').notNull().default(0),
  terms_ar: text('terms_ar').notNull().default(''),
  weight: integer('weight').notNull().default(10),
  is_active: integer('is_active').notNull().default(1),
  created_at: text('created_at').notNull().default(''),
  updated_at: text('updated_at').notNull().default(''),
});

export const rewardBoxPrizes = pgTable(
  'reward_box_prizes',
  {
    id: text('id').primaryKey(),
    box_id: text('box_id').notNull(),
    prize_id: text('prize_id').notNull(),
    drop_weight: integer('drop_weight').notNull().default(10),
  },
  (table) => [index('pg_idx_reward_box_prizes_box').on(table.box_id, table.prize_id)]
);

export const customerRewardAccounts = pgTable('customer_reward_accounts', {
  customer_id: text('customer_id').primaryKey(),
  total_keys_earned: integer('total_keys_earned').notNull().default(0),
  available_keys: integer('available_keys').notNull().default(0),
  keys_spent: integer('keys_spent').notNull().default(0),
  completed_orders_count: integer('completed_orders_count').notNull().default(0),
  streak_count: integer('streak_count').notNull().default(0),
  last_order_at: text('last_order_at'),
  updated_at: text('updated_at').notNull().default(''),
});

export const rewardKeyLedger = pgTable(
  'reward_key_ledger',
  {
    id: text('id').primaryKey(),
    customer_id: text('customer_id').notNull(),
    delta_keys: integer('delta_keys').notNull(),
    reason_type: text('reason_type').notNull(),
    reference_order_id: text('reference_order_id'),
    reference_box_id: text('reference_box_id'),
    campaign_id: text('campaign_id'),
    note_ar: text('note_ar').notNull().default(''),
    created_at: text('created_at').notNull().default(''),
  },
  (table) => [index('pg_idx_reward_key_ledger_cust').on(table.customer_id)]
);

export const customerRewards = pgTable(
  'customer_rewards',
  {
    id: text('id').primaryKey(),
    customer_id: text('customer_id').notNull(),
    prize_id: text('prize_id').notNull(),
    campaign_id: text('campaign_id'),
    box_id: text('box_id'),
    opening_id: text('opening_id'),
    source_type: text('source_type').notNull().default('box_open'),
    reward_name_ar: text('reward_name_ar').notNull(),
    reward_description_ar: text('reward_description_ar').notNull().default(''),
    reward_image_url: text('reward_image_url').notNull().default(''),
    reward_type: text('reward_type').notNull(),
    value_type: text('value_type').notNull().default('fixed'),
    discount_value: doublePrecision('discount_value').notNull().default(0),
    max_discount_cap: doublePrecision('max_discount_cap').notNull().default(0),
    merchant_id: text('merchant_id'),
    product_id: text('product_id'),
    category_id: text('category_id'),
    gift_item_name_ar: text('gift_item_name_ar').notNull().default(''),
    upgrade_label_ar: text('upgrade_label_ar').notNull().default(''),
    service_key: text('service_key').notNull().default(''),
    min_order_amount: doublePrecision('min_order_amount').notNull().default(0),
    allow_stacking_with_coupons: integer('allow_stacking_with_coupons').notNull().default(0),
    auto_apply: integer('auto_apply').notNull().default(0),
    terms_ar: text('terms_ar').notNull().default(''),
    status: text('status').notNull().default('available'),
    approval_status: text('approval_status').notNull().default('approved'),
    reserved_order_id: text('reserved_order_id'),
    used_order_id: text('used_order_id'),
    applied_discount_amount: doublePrecision('applied_discount_amount').notNull().default(0),
    expires_at: text('expires_at'),
    issued_at: text('issued_at').notNull().default(''),
    used_at: text('used_at'),
  },
  (table) => [
    index('pg_idx_customer_rewards_cust_status').on(table.customer_id, table.status),
    index('pg_idx_customer_rewards_order').on(table.reserved_order_id),
  ]
);

export const rewardBoxOpenings = pgTable(
  'reward_box_openings',
  {
    id: text('id').primaryKey(),
    idempotency_key: text('idempotency_key'),
    customer_id: text('customer_id').notNull(),
    box_id: text('box_id').notNull(),
    campaign_id: text('campaign_id'),
    prize_id: text('prize_id').notNull(),
    customer_reward_id: text('customer_reward_id').notNull(),
    keys_spent: integer('keys_spent').notNull().default(0),
    reveal_acknowledged: integer('reveal_acknowledged').notNull().default(0),
    opened_at: text('opened_at').notNull().default(''),
  },
  (table) => [index('pg_idx_reward_box_openings_cust').on(table.customer_id)]
);

export const rewardAuditLogs = pgTable(
  'reward_audit_logs',
  {
    id: text('id').primaryKey(),
    actor_id: text('actor_id'),
    actor_name: text('actor_name').notNull().default(''),
    actor_role: text('actor_role').notNull().default('system'),
    action: text('action').notNull(),
    entity_type: text('entity_type').notNull(),
    entity_id: text('entity_id'),
    customer_id: text('customer_id'),
    details_ar: text('details_ar').notNull().default(''),
    meta_json: text('meta_json').notNull().default('{}'),
    created_at: text('created_at').notNull().default(''),
  },
  (table) => [index('pg_idx_reward_audit_created').on(table.created_at)]
);

// 13. WhatsApp Provider Order Alerts & Sender Gateway Tables
export const whatsappSettings = pgTable('whatsapp_settings', {
  id: text('id').primaryKey(),
  is_enabled: integer('is_enabled').notNull().default(0),
  transport_mode: text('transport_mode').notNull().default('baileys_qr'),
  sender_phone: text('sender_phone').notNull().default(''),
  default_country_code: text('default_country_code').notNull().default('20'),
  respect_provider_availability: integer('respect_provider_availability').notNull().default(1),
  notify_merchants: integer('notify_merchants').notNull().default(1),
  notify_captains: integer('notify_captains').notNull().default(1),
  notify_service_providers: integer('notify_service_providers').notNull().default(1),
  broadcast_unassigned_captains: integer('broadcast_unassigned_captains').notNull().default(1),
  max_broadcast_recipients: integer('max_broadcast_recipients').notNull().default(8),
  meta_phone_number_id: text('meta_phone_number_id').notNull().default(''),
  meta_access_token: text('meta_access_token').notNull().default(''),
  meta_template_name: text('meta_template_name').notNull().default(''),
  meta_language: text('meta_language').notNull().default('ar'),
  gateway_url: text('gateway_url').notNull().default(''),
  gateway_token: text('gateway_token').notNull().default(''),
  merchant_template_ar: text('merchant_template_ar').notNull().default(''),
  captain_template_ar: text('captain_template_ar').notNull().default(''),
  service_provider_template_ar: text('service_provider_template_ar').notNull().default(''),
  updated_by: text('updated_by').notNull().default(''),
  updated_at: text('updated_at').notNull().default(''),
});

export const whatsappAuthState = pgTable('whatsapp_auth_state', {
  key: text('key').primaryKey(),
  value_json: text('value_json').notNull(),
  updated_at: text('updated_at').notNull().default(''),
});

export const whatsappMessageLogs = pgTable(
  'whatsapp_message_logs',
  {
    id: text('id').primaryKey(),
    event_type: text('event_type').notNull(),
    recipient_role: text('recipient_role').notNull(),
    recipient_id: text('recipient_id'),
    recipient_name: text('recipient_name').notNull().default(''),
    recipient_phone: text('recipient_phone').notNull().default(''),
    sender_phone: text('sender_phone').notNull().default(''),
    reference_type: text('reference_type').notNull().default(''),
    reference_id: text('reference_id').notNull().default(''),
    reference_number: text('reference_number').notNull().default(''),
    message_text: text('message_text').notNull().default(''),
    status: text('status').notNull().default('sent'),
    error_message: text('error_message').notNull().default(''),
    transport_mode: text('transport_mode').notNull().default('baileys_qr'),
    created_at: text('created_at').notNull().default(''),
  },
  (table) => [
    index('pg_idx_wa_logs_created').on(table.created_at),
    index('pg_idx_wa_logs_ref').on(table.reference_type, table.reference_id),
  ]
);



// Home services / craftsmen (قسم الخدمات والصنايعية). These tables MUST stay
// in the Cloud SQL sync registry (cloudSqlPersistence.ts): they used to live
// only in the ephemeral local SQLite file, so every container restart wiped
// registered craftsmen and service requests while the catalog reseeded.

export const homeServiceCategories = pgTable('home_service_categories', {
  id: text('id').primaryKey(),
  slug: text('slug').notNull(),
  name_ar: text('name_ar').notNull(),
  name_en: text('name_en').notNull().default(''),
  icon_key: text('icon_key').notNull().default('handyman'),
  description_ar: text('description_ar').notNull().default(''),
  is_active: integer('is_active').notNull().default(1),
  sort_order: integer('sort_order').notNull().default(10),
  created_at: text('created_at').notNull().default(''),
  updated_at: text('updated_at').notNull().default(''),
  catalog_kind: text('catalog_kind').notNull().default('legacy'),
});

export const homeServicesCatalog = pgTable('home_services_catalog', {
  id: text('id').primaryKey(),
  section_id: text('section_id').notNull(),
  name_ar: text('name_ar').notNull(),
  icon_key: text('icon_key').notNull().default('handyman'),
  is_active: integer('is_active').notNull().default(1),
  warranty_allowed: integer('warranty_allowed').notNull().default(1),
  sort_order: integer('sort_order').notNull().default(10),
  created_at: text('created_at').notNull().default(''),
  updated_at: text('updated_at').notNull().default(''),
});

export const homeServicesSettings = pgTable('home_services_settings', {
  key: text('key').primaryKey(),
  value: text('value').notNull().default(''),
});

export const serviceProviders = pgTable('service_providers', {
  id: text('id').primaryKey(),
  full_name: text('full_name').notNull(),
  display_name_ar: text('display_name_ar').notNull(),
  phone: text('phone').notNull(),
  email: text('email'),
  password_hash: text('password_hash').notNull(),
  category_id: text('category_id').notNull(),
  specialties_json: text('specialties_json').notNull().default('[]'),
  city: text('city').notNull().default('المنزلة'),
  zone_id: text('zone_id'),
  zone_name: text('zone_name').notNull().default('وسط مدينة المنزلة'),
  address: text('address').notNull().default(''),
  bio: text('bio').notNull().default(''),
  inspection_fee: doublePrecision('inspection_fee').notNull().default(50),
  pricing_notes: text('pricing_notes').notNull().default(''),
  price_list_json: text('price_list_json').notNull().default('[]'),
  working_hours: text('working_hours').notNull().default('9:00 ص - 9:00 م'),
  portfolio_photos_json: text('portfolio_photos_json').notNull().default('[]'),
  avatar_url: text('avatar_url').notNull().default(''),
  national_id: text('national_id').notNull().default(''),
  national_id_photo_url: text('national_id_photo_url').notNull().default(''),
  approval_status: text('approval_status').notNull().default('pending_review'),
  rejection_reason: text('rejection_reason'),
  admin_notes: text('admin_notes'),
  is_available: integer('is_available').notNull().default(1),
  rating_avg: doublePrecision('rating_avg').notNull().default(5),
  rating_count: integer('rating_count').notNull().default(0),
  completed_jobs_count: integer('completed_jobs_count').notNull().default(0),
  token_version: integer('token_version').notNull().default(0),
  tracking_code: text('tracking_code').notNull().default(''),
  created_at: text('created_at').notNull().default(''),
  updated_at: text('updated_at').notNull().default(''),
  provider_mode: text('provider_mode').notNull().default('mobile'),
  lat: doublePrecision('lat'),
  lng: doublePrecision('lng'),
  warranty_days: integer('warranty_days').notNull().default(0),
  contract_version: integer('contract_version').notNull().default(0),
  contract_accepted_at: text('contract_accepted_at'),
  contract_snapshot: text('contract_snapshot').notNull().default(''),
});

export const serviceProviderServices = pgTable('service_provider_services', {
  id: text('id').primaryKey(),
  provider_id: text('provider_id').notNull(),
  service_id: text('service_id').notNull(),
});

export const homeServiceRequests = pgTable('home_service_requests', {
  id: text('id').primaryKey(),
  request_number: text('request_number').notNull(),
  customer_id: text('customer_id'),
  customer_name: text('customer_name').notNull(),
  customer_phone: text('customer_phone').notNull(),
  category_id: text('category_id').notNull(),
  category_name_ar: text('category_name_ar').notNull().default(''),
  provider_id: text('provider_id'),
  provider_name: text('provider_name'),
  provider_phone: text('provider_phone'),
  title: text('title').notNull().default(''),
  description: text('description').notNull(),
  photos_json: text('photos_json').notNull().default('[]'),
  completion_photos_json: text('completion_photos_json').notNull().default('[]'),
  price_status: text('price_status').notNull().default(''),
  zone_id: text('zone_id'),
  address: text('address').notNull(),
  lat: doublePrecision('lat'),
  lng: doublePrecision('lng'),
  preferred_time: text('preferred_time').notNull().default('في أقرب وقت'),
  inspection_fee: doublePrecision('inspection_fee').notNull().default(0),
  quoted_price: doublePrecision('quoted_price'),
  final_price: doublePrecision('final_price'),
  status: text('status').notNull().default('pending'),
  completion_otp: text('completion_otp').notNull(),
  customer_rating: integer('customer_rating'),
  customer_review: text('customer_review'),
  admin_notes: text('admin_notes'),
  created_at: text('created_at').notNull().default(''),
  updated_at: text('updated_at').notNull().default(''),
  completed_at: text('completed_at'),
  service_id: text('service_id'),
  service_name_ar: text('service_name_ar').notNull().default(''),
  voice_url: text('voice_url').notNull().default(''),
  location_type: text('location_type').notNull().default('custom'),
  problem_address: text('problem_address').notNull().default(''),
  offered_at: text('offered_at'),
  offer_expires_at: text('offer_expires_at'),
  rejected_provider_ids_json: text('rejected_provider_ids_json').notNull().default('[]'),
  arrived_at: text('arrived_at'),
  warranty_days: integer('warranty_days').notNull().default(0),
});

export const homeServiceMessages = pgTable('home_service_messages', {
  id: text('id').primaryKey(),
  request_id: text('request_id').notNull(),
  sender_role: text('sender_role').notNull(),
  sender_id: text('sender_id').notNull().default(''),
  sender_name: text('sender_name').notNull().default(''),
  type: text('type').notNull().default('text'),
  body: text('body').notNull().default(''),
  media_url: text('media_url').notNull().default(''),
  lat: doublePrecision('lat'),
  lng: doublePrecision('lng'),
  metadata_json: text('metadata_json').notNull().default('{}'),
  created_at: text('created_at').notNull().default(''),
});

export const chatModerationWarnings = pgTable('chat_moderation_warnings', {
  id: text('id').primaryKey(),
  offender_role: text('offender_role').notNull(),
  offender_id: text('offender_id').notNull(),
  phone_normalized: text('phone_normalized').notNull().default(''),
  request_id: text('request_id').notNull(),
  message_id: text('message_id').notNull(),
  category: text('category').notNull(),
  evidence: text('evidence').notNull().default(''),
  warning_number: integer('warning_number').notNull().default(1),
  action: text('action').notNull().default('warning'),
  created_at: text('created_at').notNull().default(''),
});

export const bannedPhones = pgTable('banned_phones', {
  phone_normalized: text('phone_normalized').primaryKey(),
  reason: text('reason').notNull().default(''),
  source_customer_id: text('source_customer_id').notNull().default(''),
  created_at: text('created_at').notNull().default(''),
});

// Remaining operational tables joined Cloud SQL sync on 2026-12-22
// (wallet/shift/commission, carts/radar/scratch, cargo, admin ops,
// dispatch attempts): previously local-only, lost on container restart.
export const captainWalletTransactions = pgTable('captain_wallet_transactions', {
  id: text('id').primaryKey(),
  captain_id: text('captain_id').notNull(),
  wallet_id: text('wallet_id').notNull(),
  tx_type: text('tx_type').notNull(),
  direction: text('direction').notNull(),
  amount: doublePrecision('amount').notNull(),
  requested_amount: doublePrecision('requested_amount').notNull().default(0),
  balance_before: doublePrecision('balance_before').notNull(),
  balance_after: doublePrecision('balance_after').notNull(),
  payment_method: text('payment_method').notNull().default(''),
  reference_type: text('reference_type').notNull().default(''),
  reference_id: text('reference_id').notNull().default(''),
  reference_number: text('reference_number').notNull().default(''),
  note_ar: text('note_ar').notNull().default(''),
  actor_id: text('actor_id').notNull().default(''),
  actor_name: text('actor_name').notNull().default(''),
  idempotency_key: text('idempotency_key').notNull(),
  created_at: text('created_at').notNull().default(''),
});

export const captainWalletChatMessages = pgTable('captain_wallet_chat_messages', {
  id: text('id').primaryKey(),
  captain_id: text('captain_id').notNull(),
  sender_role: text('sender_role').notNull(),
  sender_id: text('sender_id').notNull().default(''),
  sender_name: text('sender_name').notNull().default(''),
  message_text: text('message_text').notNull().default(''),
  payment_method: text('payment_method').notNull().default(''),
  claimed_amount: doublePrecision('claimed_amount').notNull().default(0),
  receipt_image_url: text('receipt_image_url').notNull().default(''),
  topup_status: text('topup_status').notNull().default('none'),
  credited_amount: doublePrecision('credited_amount').notNull().default(0),
  reviewed_by_id: text('reviewed_by_id'),
  reviewed_by_name: text('reviewed_by_name'),
  reviewed_at: text('reviewed_at'),
  is_read_by_admin: integer('is_read_by_admin').notNull().default(0),
  is_read_by_captain: integer('is_read_by_captain').notNull().default(0),
  created_at: text('created_at').notNull().default(''),
});

export const dailyShiftOperations = pgTable('daily_shift_operations', {
  id: text('id').primaryKey(),
  party_type: text('party_type').notNull(),
  party_id: text('party_id').notNull(),
  party_name: text('party_name').notNull().default(''),
  party_phone: text('party_phone').notNull().default(''),
  period_start: text('period_start').notNull(),
  period_end: text('period_end').notNull(),
  orders_count: integer('orders_count').notNull().default(0),
  gross_amount: doublePrecision('gross_amount').notNull().default(0),
  commission_amount: doublePrecision('commission_amount').notNull().default(0),
  cash_amount: doublePrecision('cash_amount').notNull().default(0),
  network_amount: doublePrecision('network_amount').notNull().default(0),
  order_ids_json: text('order_ids_json').notNull().default('[]'),
  settled_by: text('settled_by').notNull().default(''),
  settled_by_role: text('settled_by_role').notNull().default(''),
  created_at: text('created_at').notNull().default(''),
});

export const commissionSettings = pgTable('commission_settings', {
  id: text('id').primaryKey(),
  captain_delivery_commission_pct: doublePrecision('captain_delivery_commission_pct').notNull().default(15),
  default_merchant_commission_pct: doublePrecision('default_merchant_commission_pct').notNull().default(5),
  parcels_commission_pct: doublePrecision('parcels_commission_pct').notNull().default(20),
  rides_commission_pct: doublePrecision('rides_commission_pct').notNull().default(12),
  travel_commission_pct: doublePrecision('travel_commission_pct').notNull().default(10),
  cargo_commission_pct: doublePrecision('cargo_commission_pct').notNull().default(15),
  home_services_commission_pct: doublePrecision('home_services_commission_pct').notNull().default(10),
  market_commission_pct: doublePrecision('market_commission_pct').notNull().default(5),
  updated_by: text('updated_by').notNull().default('system'),
  updated_at: text('updated_at').notNull().default(''),
});

export const customerCarts = pgTable('customer_carts', {
  customer_id: text('customer_id').primaryKey(),
  items_json: text('items_json').notNull().default('[]'),
  fingerprint: text('fingerprint').notNull().default(''),
  subtotal: doublePrecision('subtotal').notNull().default(0),
  item_count: integer('item_count').notNull().default(0),
  stage: integer('stage').notNull().default(0),
  discount_status: text('discount_status').notNull().default('none'),
  discount_amount: doublePrecision('discount_amount').notNull().default(0),
  discount_offered_at: text('discount_offered_at'),
  discount_redeemed_order_id: text('discount_redeemed_order_id'),
  updated_at: text('updated_at').notNull().default(''),
});

export const abandonedCartSettings = pgTable('abandoned_cart_settings', {
  id: text('id').primaryKey(),
  is_enabled: integer('is_enabled').notNull().default(1),
  reminder1_hours: doublePrecision('reminder1_hours').notNull().default(2),
  reminder2_hours: doublePrecision('reminder2_hours').notNull().default(48),
  discount_days: doublePrecision('discount_days').notNull().default(10),
  discount_amount: doublePrecision('discount_amount').notNull().default(10),
  discount_min_subtotal: doublePrecision('discount_min_subtotal').notNull().default(300),
  updated_at: text('updated_at').notNull().default(''),
});

export const radarChallenges = pgTable('radar_challenges', {
  id: text('id').primaryKey(),
  customer_id: text('customer_id').notNull(),
  captain_id: text('captain_id').notNull(),
  captain_has_order: integer('captain_has_order').notNull(),
  is_key_eligible: integer('is_key_eligible').notNull().default(0),
  cycle_key: text('cycle_key').notNull(),
  day_key: text('day_key').notNull(),
  status: text('status').notNull().default('pending'),
  customer_answer: integer('customer_answer'),
  is_correct: integer('is_correct'),
  key_granted: integer('key_granted').notNull().default(0),
  created_at: text('created_at').notNull().default(''),
  expires_at: text('expires_at').notNull(),
  answered_at: text('answered_at'),
});

export const radarSettings = pgTable('radar_settings', {
  id: text('id').primaryKey(),
  is_enabled: integer('is_enabled').notNull().default(0),
  monthly_limit: integer('monthly_limit').notNull().default(10),
  eligible_limit: integer('eligible_limit').notNull().default(3),
  daily_limit: integer('daily_limit').notNull().default(1),
  radius_meters: integer('radius_meters').notNull().default(1500),
  cycle_start_day: integer('cycle_start_day').notNull().default(1),
  challenge_ttl_hours: integer('challenge_ttl_hours').notNull().default(12),
  updated_at: text('updated_at').notNull().default(''),
});

export const scratchCouponCards = pgTable('scratch_coupon_cards', {
  id: text('id').primaryKey(),
  customer_id: text('customer_id').notNull(),
  coupon_id: text('coupon_id'),
  coupon_code: text('coupon_code').notNull().default(''),
  status: text('status').notNull().default('issued'),
  keys_spent: integer('keys_spent').notNull().default(0),
  prize_name_ar: text('prize_name_ar').notNull().default(''),
  discount_type: text('discount_type').notNull().default('fixed'),
  discount_value: doublePrecision('discount_value').notNull().default(0),
  max_discount: doublePrecision('max_discount').notNull().default(0),
  min_order_amount: doublePrecision('min_order_amount').notNull().default(0),
  estimated_cost: doublePrecision('estimated_cost').notNull().default(0),
  issued_at: text('issued_at').notNull().default(''),
  scratched_at: text('scratched_at'),
  expires_at: text('expires_at'),
});

export const scratchCouponSettings = pgTable('scratch_coupon_settings', {
  id: text('id').primaryKey(),
  is_enabled: integer('is_enabled').notNull().default(1),
  keys_per_card: integer('keys_per_card').notNull().default(1),
  max_cards_per_customer_per_day: integer('max_cards_per_customer_per_day').notNull().default(3),
  budget_cap: doublePrecision('budget_cap').notNull().default(25000),
  spent_budget: doublePrecision('spent_budget').notNull().default(0),
  validity_days: integer('validity_days').notNull().default(14),
  allow_sharing: integer('allow_sharing').notNull().default(1),
  prizes_json: text('prizes_json').notNull().default('[]'),
  updated_at: text('updated_at').notNull().default(''),
});

export const cargoMoveRequests = pgTable('cargo_move_requests', {
  id: text('id').primaryKey(),
  request_number: text('request_number').notNull(),
  customer_id: text('customer_id'),
  customer_name: text('customer_name').notNull(),
  customer_phone: text('customer_phone').notNull().default(''),
  zone_id: text('zone_id').notNull().default('zn_city_center'),
  vehicle_choice: text('vehicle_choice').notNull(),
  recommended_vehicle: text('recommended_vehicle'),
  final_vehicle: text('final_vehicle'),
  ai_recommendation_json: text('ai_recommendation_json'),
  pickup_address: text('pickup_address').notNull(),
  pickup_lat: doublePrecision('pickup_lat'),
  pickup_lng: doublePrecision('pickup_lng'),
  dropoff_address: text('dropoff_address').notNull(),
  dropoff_lat: doublePrecision('dropoff_lat'),
  dropoff_lng: doublePrecision('dropoff_lng'),
  distance_km: doublePrecision('distance_km').notNull().default(3.5),
  items_description: text('items_description').notNull().default(''),
  photos_json: text('photos_json').notNull().default('[]'),
  needs_workers: integer('needs_workers').notNull().default(0),
  workers_count: integer('workers_count').notNull().default(0),
  floor_notes: text('floor_notes').notNull().default(''),
  schedule_type: text('schedule_type').notNull().default('immediate'),
  scheduled_at: text('scheduled_at'),
  base_fare: doublePrecision('base_fare').notNull().default(0),
  distance_fare: doublePrecision('distance_fare').notNull().default(0),
  workers_fare: doublePrecision('workers_fare').notNull().default(0),
  estimated_total: doublePrecision('estimated_total').notNull().default(0),
  estimated_min_total: doublePrecision('estimated_min_total'),
  estimated_max_total: doublePrecision('estimated_max_total'),
  final_total: doublePrecision('final_total'),
  status: text('status').notNull().default('pending'),
  captain_id: text('captain_id'),
  captain_name: text('captain_name'),
  captain_phone: text('captain_phone'),
  captain_vehicle_plate: text('captain_vehicle_plate'),
  captain_lat: doublePrecision('captain_lat'),
  captain_lng: doublePrecision('captain_lng'),
  delivery_otp: text('delivery_otp').notNull(),
  customer_confirmed_at: text('customer_confirmed_at'),
  delivered_at: text('delivered_at'),
  cancelled_at: text('cancelled_at'),
  cancellation_reason: text('cancellation_reason'),
  admin_notes: text('admin_notes').notNull().default(''),
  offered_captain_id: text('offered_captain_id'),
  offered_captain_name: text('offered_captain_name'),
  offer_expires_at: text('offer_expires_at'),
  rejected_captain_ids_json: text('rejected_captain_ids_json').notNull().default('[]'),
  captain_accepted_at: text('captain_accepted_at'),
  workers_json: text('workers_json').notNull().default('[]'),
  workers_service_id: text('workers_service_id'),
  workers_dispatch_at: text('workers_dispatch_at'),
  workers_notified_at: text('workers_notified_at'),
  items_json: text('items_json').notNull().default('[]'),
  created_at: text('created_at').notNull().default(''),
  updated_at: text('updated_at').notNull().default(''),
});

export const cargoMoveMedia = pgTable('cargo_move_media', {
  id: text('id').primaryKey(),
  mime_type: text('mime_type').notNull(),
  data_url: text('data_url').notNull(),
  byte_size: integer('byte_size').notNull().default(0),
  created_at: text('created_at').notNull().default(''),
});

export const adminTasks = pgTable('admin_tasks', {
  id: text('id').primaryKey(),
  title_ar: text('title_ar').notNull(),
  description_ar: text('description_ar').notNull(),
  task_type: text('task_type').notNull().default('general'),
  priority: text('priority').notNull().default('important'),
  status: text('status').notNull().default('new'),
  assigned_to_id: text('assigned_to_id').notNull(),
  assigned_to_name: text('assigned_to_name').notNull(),
  assigned_to_role: text('assigned_to_role').notNull(),
  assigned_by_id: text('assigned_by_id').notNull(),
  assigned_by_name: text('assigned_by_name').notNull(),
  related_order_id: text('related_order_id'),
  related_alert_id: text('related_alert_id'),
  due_at: text('due_at'),
  accepted_at: text('accepted_at'),
  completed_at: text('completed_at'),
  staff_notes: text('staff_notes'),
  dedupe_key: text('dedupe_key'),
  created_at: text('created_at').notNull().default(''),
  updated_at: text('updated_at').notNull().default(''),
});

export const adminTaskEvents = pgTable('admin_task_events', {
  id: text('id').primaryKey(),
  task_id: text('task_id').notNull(),
  event_type: text('event_type').notNull(),
  actor_id: text('actor_id'),
  actor_name: text('actor_name').notNull(),
  actor_role: text('actor_role').notNull(),
  old_status: text('old_status'),
  new_status: text('new_status'),
  note: text('note'),
  created_at: text('created_at').notNull().default(''),
});

export const adminAlerts = pgTable('admin_alerts', {
  id: text('id').primaryKey(),
  alert_type: text('alert_type').notNull(),
  severity: text('severity').notNull().default('important'),
  target_role: text('target_role').notNull().default('operations_manager'),
  entity_type: text('entity_type').notNull(),
  entity_id: text('entity_id').notNull(),
  order_id: text('order_id'),
  title_ar: text('title_ar').notNull(),
  body_ar: text('body_ar').notNull(),
  dedupe_key: text('dedupe_key').notNull(),
  occurred_at: text('occurred_at').notNull(),
  first_notified_at: text('first_notified_at'),
  last_notified_at: text('last_notified_at'),
  escalation_level: integer('escalation_level').notNull().default(0),
  status: text('status').notNull().default('open'),
  assigned_admin_id: text('assigned_admin_id'),
  assigned_admin_name: text('assigned_admin_name'),
  action_taken: text('action_taken'),
  resolved_by_id: text('resolved_by_id'),
  resolved_by_name: text('resolved_by_name'),
  resolved_at: text('resolved_at'),
  metadata_json: text('metadata_json').notNull().default('{}'),
  created_at: text('created_at').notNull().default(''),
  updated_at: text('updated_at').notNull().default(''),
});

export const adminAlertSettings = pgTable('admin_alert_settings', {
  id: integer('id').primaryKey(),
  enabled: integer('enabled').notNull().default(1),
  unassigned_alert_min: integer('unassigned_alert_min').notNull().default(5),
  unassigned_urgent_min: integer('unassigned_urgent_min').notNull().default(10),
  max_assign_attempts_urgent: integer('max_assign_attempts_urgent').notNull().default(3),
  merchant_accept_delay_min: integer('merchant_accept_delay_min').notNull().default(5),
  merchant_prep_delay_min: integer('merchant_prep_delay_min').notNull().default(15),
  captain_stalled_min: integer('captain_stalled_min').notNull().default(7),
  delivery_delay_min: integer('delivery_delay_min').notNull().default(35),
  escalation_interval_min: integer('escalation_interval_min').notNull().default(5),
  updated_by: text('updated_by'),
  updated_at: text('updated_at').notNull().default(''),
});

export const orderDispatchAttempts = pgTable('order_dispatch_attempts', {
  id: text('id').primaryKey(),
  order_id: text('order_id').notNull(),
  captain_id: text('captain_id'),
  captain_name: text('captain_name'),
  attempt_number: integer('attempt_number').notNull().default(1),
  status: text('status').notNull().default('offered'),
  reason: text('reason'),
  triggered_by: text('triggered_by').notNull().default('system'),
  created_at: text('created_at').notNull().default(''),
  responded_at: text('responded_at'),
});

export const adminAutoChatConfig = pgTable('admin_auto_chat_config', {
  id: integer('id').primaryKey(),
  enabled: integer('enabled').notNull().default(1),
  message_type: text('message_type').notNull().default('text'),
  message_text: text('message_text').notNull().default(''),
  media_url: text('media_url').notNull().default(''),
  poll_options: text('poll_options').notNull().default(''),
  trigger_status: text('trigger_status').notNull().default('delivered'),
  updated_at: text('updated_at'),
});

export const orderOfferMigrations = pgTable('order_offer_migrations', {
  key: text('key').primaryKey(),
  applied_at: text('applied_at').notNull().default(''),
});

export const providerSupportMessages = pgTable('provider_support_messages', {
  id: text('id').primaryKey(),
  provider_id: text('provider_id').notNull(),
  sender_role: text('sender_role').notNull(),
  sender_name: text('sender_name').notNull().default(''),
  body: text('body').notNull().default(''),
  is_read_by_admin: integer('is_read_by_admin').notNull().default(0),
  is_read_by_provider: integer('is_read_by_provider').notNull().default(0),
  created_at: text('created_at').notNull().default(''),
});

// سوق اطلبها (2026-12-25): new tables only — no new columns on existing
// tables (Cloud SQL user has no DDL privilege, 42501 took the platform down
// 2026-12-22). These are registered as OPTIONAL in cloudSqlPersistence: if
// CREATE TABLE is refused in PostgreSQL, sync/hydration/backfill skip them
// with a warning instead of failing mutations. Listing extras (multiple
// images, approval/expiry/sold timestamps, rejection reason) live in
// market_listing_extras keyed by listing_id for the same reason.
export const marketListingExtras = pgTable('market_listing_extras', {
  listing_id: text('listing_id').primaryKey(),
  images_json: text('images_json').notNull().default('[]'),
  approved_at: text('approved_at'),
  expires_at: text('expires_at'),
  sold_at: text('sold_at'),
  rejection_reason: text('rejection_reason'),
  status_changed_at: text('status_changed_at'),
  updated_at: text('updated_at').notNull().default(''),
});

export const marketSettings = pgTable('market_settings', {
  id: text('id').primaryKey(),
  display_days: integer('display_days').notNull().default(14),
  purge_after_days: integer('purge_after_days').notNull().default(7),
  updated_by: text('updated_by').notNull().default(''),
  updated_at: text('updated_at').notNull().default(''),
});

export const marketLikes = pgTable('market_likes', {
  id: text('id').primaryKey(),
  listing_id: text('listing_id').notNull(),
  customer_id: text('customer_id').notNull(),
  created_at: text('created_at').notNull().default(''),
});

export const marketReports = pgTable('market_reports', {
  id: text('id').primaryKey(),
  listing_id: text('listing_id').notNull(),
  reporter_id: text('reporter_id').notNull(),
  reporter_name: text('reporter_name').notNull().default(''),
  reason: text('reason').notNull().default(''),
  status: text('status').notNull().default('open'),
  resolved_by: text('resolved_by').notNull().default(''),
  resolved_at: text('resolved_at'),
  created_at: text('created_at').notNull().default(''),
});

export const marketChats = pgTable('market_chats', {
  id: text('id').primaryKey(),
  listing_id: text('listing_id').notNull(),
  buyer_id: text('buyer_id').notNull(),
  buyer_name: text('buyer_name').notNull().default(''),
  seller_id: text('seller_id').notNull(),
  seller_name: text('seller_name').notNull().default(''),
  created_at: text('created_at').notNull().default(''),
  updated_at: text('updated_at').notNull().default(''),
});

export const marketChatMessages = pgTable('market_chat_messages', {
  id: text('id').primaryKey(),
  chat_id: text('chat_id').notNull(),
  sender_id: text('sender_id').notNull(),
  sender_name: text('sender_name').notNull().default(''),
  sender_role: text('sender_role').notNull().default('buyer'),
  body: text('body').notNull().default(''),
  is_read: integer('is_read').notNull().default(0),
  created_at: text('created_at').notNull().default(''),
});

export const marketSupportMessages = pgTable('market_support_messages', {
  id: text('id').primaryKey(),
  customer_id: text('customer_id').notNull(),
  customer_name: text('customer_name').notNull().default(''),
  sender_role: text('sender_role').notNull().default('customer'),
  sender_id: text('sender_id').notNull().default(''),
  sender_name: text('sender_name').notNull().default(''),
  body: text('body').notNull().default(''),
  is_read_by_admin: integer('is_read_by_admin').notNull().default(0),
  is_read_by_customer: integer('is_read_by_customer').notNull().default(0),
  created_at: text('created_at').notNull().default(''),
});

// فقاعة تنزيل التطبيق العائمة (أنس 2026-12-27): إعداداتها وملفها
// المرفوع في جدولين جديدين مسجلين OPTIONAL في cloudSqlPersistence،
// بنفس نمط جداول السوق، لأن مستخدم Cloud SQL بلا صلاحية إنشاء جداول.
export const downloadBubbleSettings = pgTable('download_bubble_settings', {
  id: text('id').primaryKey(),
  is_enabled: integer('is_enabled').notNull().default(1),
  message_ar: text('message_ar').notNull().default('نزّل تطبيق اطلبها'),
  action_type: text('action_type').notNull().default('install'),
  action_url: text('action_url').notNull().default(''),
  file_name: text('file_name').notNull().default(''),
  show_delay_seconds: integer('show_delay_seconds').notNull().default(5),
  message_seconds: integer('message_seconds').notNull().default(6),
  reshow_after_days: integer('reshow_after_days').notNull().default(7),
  side: text('side').notNull().default('left'),
  updated_by: text('updated_by').notNull().default(''),
  updated_at: text('updated_at').notNull().default(''),
});

export const downloadBubbleFile = pgTable('download_bubble_file', {
  id: text('id').primaryKey(),
  file_name: text('file_name').notNull().default(''),
  mime_type: text('mime_type').notNull().default('application/octet-stream'),
  data_base64: text('data_base64').notNull().default(''),
  byte_size: integer('byte_size').notNull().default(0),
  updated_at: text('updated_at').notNull().default(''),
});
