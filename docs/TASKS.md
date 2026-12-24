# Colab Sessions: el ile yazım görev listesi

Eklentinin kodunu Arda yazar, Claude kod yazmaz. Claude her görevi izole bir GNOME Shell'de (headless, senin ayarlarına dokunmadan) test eder. Hata bulursa sebebini ve hangi satırda olduğunu söyler.

Her görev tek başına test edilebilecek kadar küçük tutuldu. Bir görevi bitirince commit at ve "T3 hazır" gibi yaz, test edeyim.

**Kural (EGO, "AI-generated" maddesi):** Her satırı açıklayabilmen gerekiyor. Gereksiz kod, LLM'e yazılmış gibi duran yorumlar, var olmayan API'ler ve tutarsız stil reddedilme sebebi. Kısa ve sade yaz.

Okunacaklar:
- Review kuralları: https://gjs.guide/extensions/review-guidelines/review-guidelines.html
- Best practices: https://gjs.guide/extensions/review-guidelines/best-practices.html
- Başlangıç: https://gjs.guide/extensions/development/creating.html

---

## Arka uç seçiminden bağımsız görevler

### T0: Geliştirme ortamı
- `colab` klasörünü VS Code ile aç. `rewrite` dalındasın, eski kod `v1-ai-draft` dalında duruyor ama oradan kopyalama.
- Eklenti klasörünü `extension/` olarak aç. İçeriği `~/.local/share/gnome-shell/extensions/colabsessions@arda.com` altına link (`ln -s`) ile bağla. Böylece her değişiklikte kopyalamana gerek kalmaz.
- Sen X11 kullanıyorsun: değişiklikten sonra Alt+F2 → `r`.
- Loglar için: `journalctl -f -o cat /usr/bin/gnome-shell`
- Kaynak: https://gjs.guide/extensions/development/debugging.html

**Bitti sayılması için:** Henüz kod yok, sadece klasör ve link hazır.

### T1: metadata.json
- Alanlar: `uuid` (`colabsessions@arda.com`, EGO'da kalsın diye aynısı), `name`, `description`, `shell-version` (`45`'ten `50`'ye kadar), `url` (`https://github.com/wwardaww/colab-extension`).
- Ayarlar şeması kullanacaksan `settings-schema` ekle. Kullanmayacaksan ekleme.
- `session-modes` **koyma**: kilit ekranında çalışmamıza gerek yok, kural sadece `user` modu kullanılıyorsa bu anahtarın olmamasını istiyor.
- `version` alanını koyma, onu EGO atıyor.
- `donations` alanını istersen `{"github": "wwardaww"}` olarak ekle.
- Kaynak: https://gjs.guide/extensions/overview/anatomy.html#metadata-json-required

**Test:** `gnome-extensions info colabsessions@arda.com` eklentiyi görüyor.

### T2: Üst çubuk ikonu (extension.js)
- `Extension`'dan türeyen bir sınıf yaz. `enable()` içinde `PanelMenu.Button` oluştur, ikonu ekle, `Main.panel.addToStatusArea` ile panele koy. `disable()` içinde `destroy()` et ve referansı `null` yap.
- İkon dosyası: `data/icons/hicolor/scalable/apps/colab-sessions-symbolic.svg`. Bunu `extension/` altına taşı. `this.path` ile yolunu kur, `Gio.icon_new_for_string` ile `St.Icon` yap.
- Constructor'da ya da modül seviyesinde GObject oluşturma. Her şey `enable()` içinde başlamalı.
- Kaynak: https://gjs.guide/extensions/topics/extension.html, https://gjs.guide/extensions/topics/popup-menu.html (panel butonu örneği: https://gjs.guide/extensions/development/creating.html)

**Test:** İkon çıkıyor. `gnome-extensions disable` yapınca kayboluyor. Logda hata yok.

### T3: Menü iskeleti (sabit veriyle)
- Kendi `PanelMenu.Button` alt sınıfını ayrı bir dosyaya taşı (ör. `indicator.js`). `GObject.registerClass`'a **açık bir `GTypeName`** ver (ör. `ColabSessionsIndicator`). Vermezsen AI Assistant'la çakışıyor, geçen sefer bu yüzden hata almıştık.
- Menüye şu öğeleri koy: bir bilgi satırı ("No running sessions"), ayraç, "New session", "New session with…" alt menüsü (CPU, T4, L4, G4, H100, A100, TPU v5e-1, TPU v6e-1), "Stop all sessions", "Preferences".
- Şimdilik tıklayınca bir şey yapmasın. Sadece "Preferences" çalışsın: `this.openPreferences()` (bunu indicator'a callback olarak geçir).
- Kaynak: https://gjs.guide/extensions/topics/popup-menu.html

**Test:** Menü açılıyor, öğeler yerinde. Preferences boş bir pencere açıyor.

### T4: prefs.js iskeleti
- `ExtensionPreferences`'tan türeyen bir sınıf ve `fillPreferencesWindow(window)` yaz. İçine bir `Adw.PreferencesPage` ve boş gruplar koy: "Colab", "New sessions", "Scripts", "Compute units".
- prefs.js içinde `St`, `Clutter`, `Meta`, `Shell` import etme. extension.js içinde de `Gtk`, `Adw`, `Gdk` import etme.
- Kaynak: https://gjs.guide/extensions/development/preferences.html

**Test:** Ayarlar penceresi gruplarla açılıyor.

### T5: Session satırları (sabit veriyle)
- Elle yazdığın 2 örnek session'dan menü oluşturan bir metot yaz (ör. `qwen · G4`, `Unnamed session · CPU`). Her session bir `PopupSubMenuMenuItem` olsun, altında "Open in browser" ve "Stop" bulunsun.
- Menüyü yeniden kurarken eski öğeleri temizle (`removeAll` ya da kendi section'ın).
- Panel ikonunun yanına session sayısını gösteren bir `St.Label` ekle. Sayı 0 ise gizle.

**Test:** İki session ve sayaç görünüyor, alt menüler açılıyor.

---

## Arka uca bağlı görevler (karar verilince açılacak)

Bu görevler session listesinin, yeni session açmanın, durdurmanın, scriptlerin ve kapanışta durdurmanın **nereden** geleceğine bağlı: colab CLI'ı doğrudan çağırmak mı, yoksa D-Bus üzerinden bir uygulamayla konuşmak mı. Karar verilince buraya yazacağım:

- T6: Gerçek session listesini almak ve menüyü güncellemek
- T7: New session ve Stop eylemleri, sürüyor/oluşturuluyor durumları (`content-loading-symbolic` ikonu)
- T8: Bildirimler (`Main.notify`)
- T9: Script klasörü ve başlangıç scripti
- T10: Ayarlar sayfasını gerçek ayarlara bağlamak
- T11: Kapanışta tüm session'ları durdurmak
- T12: Uygulama/CLI kurulu değilse kurulum talimatı göstermek

---

## Göndermeden önce
- `shexli` temiz çıkmalı. Her `connect`'in `disable()`'da bir `disconnect`'i, her `timeout_add`'in de bir `source_remove`'u olmalı.
- Fazladan `?.`, `try/catch` ve `_destroyed` gibi bayraklar kullanma (best practices bunları işaretliyor).
- Log sadece hatalar için.
- Zip'e sadece gereken dosyalar girmeli: build scripti, `.po` ya da `.pot` olmamalı.
