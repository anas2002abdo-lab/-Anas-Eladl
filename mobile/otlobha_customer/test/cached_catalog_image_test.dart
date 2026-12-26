import 'package:flutter_test/flutter_test.dart';
import 'package:otlobha_customer/widgets/cached_catalog_image.dart';

void main() {
  group('CatalogImageCache', () {
    test('cache file name is stable per URL and differs for a new URL', () {
      const url = 'https://otlobha.ai.studio/api/public/merchant-media/mm_1?w=420';
      expect(CatalogImageCache.cacheFileName(url),
          CatalogImageCache.cacheFileName(url));
      expect(
        CatalogImageCache.cacheFileName(url),
        isNot(CatalogImageCache.cacheFileName(
            'https://otlobha.ai.studio/api/public/merchant-media/mm_2?w=420')),
      );
    });

    test('sizedMediaUrl only rewrites our merchant-media URLs', () {
      expect(
        CatalogImageCache.sizedMediaUrl(
            'https://otlobha.ai.studio/api/public/merchant-media/mm_1', 900),
        'https://otlobha.ai.studio/api/public/merchant-media/mm_1?w=900',
      );
      expect(
        CatalogImageCache.sizedMediaUrl(
            'https://otlobha.ai.studio/api/public/merchant-media/mm_1?w=320', 900),
        'https://otlobha.ai.studio/api/public/merchant-media/mm_1?w=900',
      );
      const external = 'https://sultan.mobstep.com/_next/image?q=75&w=3840';
      expect(CatalogImageCache.sizedMediaUrl(external, 420), external);
      expect(CatalogImageCache.sizedMediaUrl(external, null), external);
    });

    test('cache cap is about 50MB', () {
      expect(CatalogImageCache.maxBytes, 50 * 1024 * 1024);
    });
  });
}
