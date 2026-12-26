# LARA Google Play hazırlığı

## Sabit uygulama kimliği
- Mağaza adı: **LARA**
- Android paket kimliği: `com.ozaslan44.laraai`
- Android uygulama etiketi: **LARA**
- Web uygulaması: https://lara-ai-omega.vercel.app

Paket kimliği yayımlandıktan sonra değiştirilemez. Yeni bir uygulama kimliğiyle yeni Play Store kaydı gerekir.

## Android derleme

Derleme Capacitor 8 kullanır ve Android 16 / API 36 hedefler. Google Play, 31 Ağustos 2026'dan itibaren yeni uygulamaların en az API 36 hedeflemesini istiyor.
GitHub Actions içindeki **Build LARA Android app for Google Play** iş akışı:
1. Capacitor Android projesini üretir.
2. Mevcut LARA web uygulamasını güvenli HTTPS üzerinden açar.
3. Uygulama simgesini ve açılış görselini üretir.
4. Test için bir debug APK oluşturur.
5. İmzalama anahtarı GitHub Actions sırları olarak tanımlanmışsa Google Play için imzalı AAB oluşturur.

İmzalama sırları yoksa yalnızca test APK'sı üretilir. Debug APK Google Play'e yüklenemez.

## Play Store AAB imzalama için gereken GitHub Actions secrets
Aşağıdaki dört değer, GitHub deposunda Settings → Secrets and variables → Actions bölümüne eklenmelidir:
- `ANDROID_KEYSTORE_BASE64`: Kalıcı Android upload keystore dosyasının Base64 içeriği.
- `ANDROID_KEYSTORE_PASSWORD`: Keystore parolası.
- `ANDROID_KEY_ALIAS`: Anahtar takma adı.
- `ANDROID_KEY_PASSWORD`: Anahtar parolası.

Keystore dosyasını ve parolalarını depoya, sohbete veya kaynak koda koymayın. Tek bir kalıcı upload key güvenli biçimde yedeklenmelidir. Kaybolursa güncelleme yayımlamak zorlaşır.

## Yayın öncesi zorunlu işler
- Gerçek Android cihazda giriş, sohbet, sesli yanıt ve mikrofon testleri.
- Gizlilik politikası ve hesap/veri silme sürecinin yayımlanması.
- Play Console mağaza görselleri, kısa/uzun açıklama, destek iletişimi ve içerik derecelendirmesi.
- Google Play Data safety beyanı ve test kanalı.
- Uygulamanın Google incelemesinden geçmesi.

Bu depo değişiklikleri tek başına uygulamayı Play Store'da yayımlamaz. Play Console hesabı, imzalı AAB, mağaza bilgileri ve Google onayı gerekir.

## Taslak Google Play mağaza metni

**Kısa açıklama**

Türkçe yapay zekâ asistanın. Sor, öğren, yaz ve fikirlerini geliştir.

**Uzun açıklama**

LARA, günlük işlerinde yardımcı olmak için tasarlanmış Türkçe yapay zekâ asistanıdır.

- Sorularına anlaşılır yanıtlar al.
- Metin yazma, düzenleme ve fikir geliştirme çalışmalarında yardım al.
- Karmaşık konuları adım adım öğren.
- Hesabınla giriş yaparak sohbet geçmişine ve kayıtlı notlarına eriş.
- Desteklenen Android cihazlarda sesli giriş ve sesli yanıt özelliklerini kullan.

Yapay zekâ yanıtları hatalı veya eksik olabilir. Önemli kararlar için bilgileri güvenilir kaynaklardan doğrula.

Bu metin mağaza taslağıdır; uygulamanın gerçek cihaz testleri ve gizlilik beyanları tamamlandıktan sonra son hâline getirilmelidir.

## Google Play hesap ve test koşulları

Google'ın güncel yardım sayfasına göre Play Console tam dağıtım geliştirici kaydı tek seferlik 25 ABD dolarıdır; kimlik ve iletişim doğrulamaları da gerekir. Yeni kişisel geliştirici hesaplarında (13 Kasım 2023 sonrası açılanlar) üretim yayınına başvurmadan önce en az 12 test kullanıcısının kapalı teste kesintisiz 14 gün katılması gerekir. Hesap türüne ve açılış tarihine göre gereklilikler değişebilir.
