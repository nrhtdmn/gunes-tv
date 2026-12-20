# Çocuk Kanalım 📺

Ebeveynin seçtiği YouTube videolarını **TV gibi, tam ekran ve kilitli** gösteren bir çocuk uygulaması (PWA).
Çocuk yalnızca sizin eklediğiniz listeleri görür; arama yok, öneri yok, YouTube'a çıkış yok.

## Özellikler

- **Sadece onaylı içerik:** Oynatma listesi ya da tek video bağlantısı eklersiniz. Videolar eklendiği andaki hâliyle saklanır; liste sahibi sonradan video eklese bile çocuk görmez (siz “Yenile”ye basana kadar).
- **Kategoriler:** Her listeye ad, simge ve renk verin. Birden fazla listeyi tek kategoride birleştirebilirsiniz.
- **YouTube'a kaçış yok:** Video, `allow-popups` izni olmayan sandbox'lı bir iframe'de oynar ve üzerinde görünmez bir kalkan vardır. YouTube logosu, başlık, “Diğer videolar” ve bitiş ekranı önerileri **tıklanamaz**. Video bitince sizin listenizdeki sıradaki video başlar.
- **PIN korumalı ebeveyn paneli:** PIN, PBKDF2-SHA256 (150.000 tur, rastgele tuz) ile özetlenerek saklanır; düz metin tutulmaz. 5 hatalı denemeden sonra giderek uzayan bekleme süresi (30 sn → 15 dk).
- **Tam ekran kilidi:** Tam ekrandan çıkılırsa video durur ve “Devam etmek için dokun” ekranı gelir. Sekmeyi kapatmaya çalışınca tarayıcı onay sorar. Geri tuşu, sağ tık, yakınlaştırma, yenileme ve tarayıcı kısayolları engellenir. Chrome/Edge'de Keyboard Lock ile Esc, Alt+Tab, Win, Ctrl+W tuşları da sayfaya yönlendirilir.
- **Günlük süre sınırı:** Süre dolunca “Bugünlük bu kadar!” ekranı çıkar; devam etmek için PIN gerekir.
- **TV kumandası / klavye desteği:** Yön tuşları ile gezinme, Enter ile seçme.
- **PWA:** Ana ekrana eklenebilir, tam ekran açılır, uygulama dosyaları çevrimdışı önbelleğe alınır.
- **Yedekleme:** Listeyi `.json` olarak dışa/içe aktarın (PIN yedeğe dahil edilmez).
- Ebeveyn paneli 3 dakika işlem yapılmazsa kendiliğinden kapanır (açık unutulursa çocuk liste ekleyemesin diye).

## GitHub Pages'te yayınlama

1. GitHub'da yeni bir depo oluşturun (ör. `cocukkanalim`).
2. Bu klasördeki dosyaları depoya yükleyin:
   ```powershell
   git init
   git add .
   git commit -m "Çocuk Kanalım"
   git branch -M main
   git remote add origin https://github.com/KULLANICI_ADINIZ/cocukkanalim.git
   git push -u origin main
   ```
3. Depoda **Settings → Pages → Build and deployment → Source: Deploy from a branch**, branch: `main`, klasör: `/ (root)` seçin.
4. Birkaç dakika sonra site `https://KULLANICI_ADINIZ.github.io/cocukkanalim/` adresinde yayında olur.

> PIN şifrelemesi tarayıcının güvenli bağlamını (HTTPS) gerektirir. GitHub Pages zaten HTTPS'tir.

## İlk kurulum

1. Siteyi açın → **Kurulumu başlat** → 4-8 haneli bir PIN belirleyin.
2. Ebeveyn panelinde YouTube oynatma listesi bağlantısını yapıştırın (ör. `https://www.youtube.com/playlist?list=...`), kategori adı/simge/renk seçip **Ekle**'ye basın.
   - Liste **Herkese açık** veya **Liste dışı** olmalı (Gizli listeler okunamaz).
   - YouTube'un otomatik “Mix/Radyo” listeleri kabul edilmez, çünkü içeriğini YouTube seçer.
   - Kanal sayfası bağlantısı yerine kanalın bir oynatma listesini ekleyin.
   - Bir liste en fazla ~200 video olarak okunur.
3. İstemediğiniz videoları **Düzenle → Kaldır** ile çıkarın. Kaldırılan videolar “Yenile”de geri gelmez.
4. **Çocuk moduna dön**'e basın. Uygulama tam ekrana geçer.
5. Çıkmak için sağ üstteki 🔒 kilit → PIN → **Kilidi aç ve çık**.

## ⚠️ Önemli: Tam kilit için cihaz ayarı da gerekli

Güvenlik nedeniyle **hiçbir web sitesi** tarayıcının veya işletim sisteminin kendi çıkış yollarını tamamen engelleyemez
(ör. telefonun ana ekran tuşu, Esc'ye basılı tutmak, Ctrl+Alt+Del). Bu uygulama bunları olabildiğince zorlaştırır,
ama çocuğun uygulamadan **gerçekten** çıkamaması için cihazın kendi sabitleme özelliğini de açın:

| Cihaz | Yapılacak |
|---|---|
| **Android telefon/tablet** | Siteyi Chrome'da açın → ⋮ → **Ana ekrana ekle / Yükle**. Sonra *Ayarlar → Güvenlik → Uygulama sabitleme (Ekran sabitleme)* özelliğini açın, “Sabitlemeyi kaldırmak için PIN iste”yi işaretleyin. Uygulamayı açıp son uygulamalar ekranından **Sabitle**'ye basın. |
| **iPad / iPhone** | Safari'de **Paylaş → Ana Ekrana Ekle**. *Ayarlar → Erişilebilirlik → Rehberli Erişim*'i açın ve parola belirleyin. Uygulamayı açıp yan/ana tuşa **3 kez** basarak Rehberli Erişim'i başlatın. (iPhone'da tarayıcı tam ekran API'si olmadığı için Rehberli Erişim şarttır.) |
| **Windows bilgisayar** | En güvenlisi ayrı bir standart çocuk hesabı açıp *Ayarlar → Hesaplar → Diğer kullanıcılar → Bilgi noktası (Kiosk) ayarla* ile Edge'i “Dijital tabela / etkileşimli ekran” modunda bu adrese kilitlemek. Basit yol: Chrome/Edge'de siteyi **Yükle** ile uygulama olarak kurun. |
| **Android TV / Smart TV** | TV tarayıcısında açıp kumanda yön tuşlarıyla kullanılabilir. TV'nin ebeveyn kilidi ile diğer uygulamaları kilitleyin. |

## Bilinmesi gerekenler

- **Reklamlar:** YouTube gömülü videolarda reklam gösterebilir; bunu bir web sitesinin engellemesi mümkün değildir ve YouTube kullanım şartlarına aykırıdır. Reklamsız kullanım için YouTube Premium hesabıyla aynı tarayıcıda oturum açık olmalıdır.
- **Veriler yalnızca bu cihazda:** Liste ve PIN tarayıcının yerel depolamasında (localStorage) tutulur, hiçbir sunucuya gönderilmez. Tarayıcı verilerini silerseniz liste de silinir; düzenli olarak **Dışa aktar** ile yedek alın.
- **Gömülmeye izin vermeyen videolar** (sahibi kapatmışsa) oynatılamaz; uygulama bunları otomatik atlar.
- Video başlıkları için YouTube'un herkese açık oEmbed servisi, yedek olarak `noembed.com` kullanılır. Başka hiçbir dış servise veri gönderilmez.

## Güvenlik önlemleri (teknik)

- Sıkı **Content-Security-Policy**: yalnızca kendi dosyaları ile YouTube oynatıcısı/küçük resimleri yüklenebilir; satır içi betik yok, `object-src 'none'`, `form-action 'none'`.
- YouTube iframe'i `sandbox="allow-scripts allow-same-origin"` ile çalışır → yeni pencere/sekme açamaz, üst sayfayı yönlendiremez.
- İframe'in üstünde görünmez tıklama kalkanı; tüm kontroller uygulamanın kendi düğmeleri.
- Gömme adresi `youtube-nocookie.com` (gelişmiş gizlilik modu), `rel=0`, `iv_load_policy=3` (ek açıklamalar kapalı), `disablekb=1`, `fs=0`.
- Bağlantılar yalnızca YouTube alan adlarından kabul edilir; video/liste kimlikleri sıkı biçim denetiminden geçer. Tüm metinler `textContent` ile basılır (HTML enjeksiyonu yok).
- İçe aktarılan yedek dosyaları tek tek doğrulanır; PIN asla dosyadan alınmaz.
- `noindex` ile arama motorlarına kapalı.

## Dosyalar

```
index.html            Uygulama iskeleti ve simgeler
styles.css            Tasarım
app.js                Tüm uygulama mantığı
sw.js                 Service worker (çevrimdışı önbellek)
manifest.webmanifest  PWA tanımı
icons/                Uygulama simgeleri
.nojekyll             GitHub Pages için
```

Yerelde denemek için:

```powershell
python -m http.server 5173
```

sonra `http://localhost:5173` adresini açın.
