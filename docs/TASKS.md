# Colab Sessions: eklentiyi elden geçirme görevleri

Eski eklenti kodu yerinde duruyor: `extension.js`, `prefs.js`, `metadata.json`, `ui/indicator.js`, `lib/`, `schemas/`, `po/`. Sen bu dosyaları kendin düzenleyeceksin, Claude eklenti koduna dokunmaz. Her görevden sonra commit at ve "E3 hazır" gibi yaz. Claude izole bir GNOME Shell'de (senin ayarlarına dokunmadan) test eder, hata varsa sebebini ve satırını söyler.

**Değişen tek büyük şey şu:** Eklentinin içindeki iş mantığı yeni uygulamaya (`app/`) taşındı. Colab'ı çağırmak, session listesini tutmak, script çalıştırmak, ayarlar ve kapanışta durdurma artık uygulamanın işi. Eklenti sadece D-Bus üzerinden uygulamaya sorar, gelen cevabı gösterir ve uygulamanın metotlarını çağırır. Arayüzün tamamı [docs/DBUS.md](DBUS.md) dosyasında.

**Neden?** Reviewer iki şey söyledi. Birincisi, kod yapay zekâ ile yazılmış gibi duruyor. İkincisi, mantık eklentiden çıkıp D-Bus ile konuşan bir uygulamaya taşınmalı. İkincisi `app/` ile çözüldü. Birincisi için de her satırı kendin gözden geçirip sadeleştireceksin: gereksiz kontrolleri, LLM'e yazılmış gibi duran uzun yorumları ve kullanılmayan kodu sileceksin. Her satırı açıklayabilmen gerekiyor.

Okunacaklar:
- Review kuralları: https://gjs.guide/extensions/review-guidelines/review-guidelines.html
- Best practices: https://gjs.guide/extensions/review-guidelines/best-practices.html
- D-Bus (GJS): https://gjs.guide/guides/gio/dbus.html

---

### E0: Geliştirme ortamı
- `colab` klasörünü VS Code'da aç, `rewrite` dalında çalışacaksın.
- Şu an `~/.local/share/gnome-shell/extensions/colabsessions@arda.com` içinde eski zip'in bir kopyası var. Onu sil, yerine `colab` klasörüne bir link (`ln -s`) koy. Böylece her düzenleme doğrudan etkili olur.
- Uygulamayı geliştirme sırasında sahte colab ile çalıştır, böylece CU harcamazsın:
  `COLAB_SESSIONS_COLAB=$PWD/tests/fake-colab gjs -m app/main.js`
- Sen X11 kullanıyorsun: değişiklikten sonra Alt+F2 → `r`. Loglar için: `journalctl -f -o cat /usr/bin/gnome-shell`

**Test:** `gdbus introspect --session --dest io.github.wwardaww.ColabSessions --object-path /io/github/wwardaww/ColabSessions` arayüzü listeliyor.

### E1: metadata.json
- `session-modes` satırını sil. Artık kilit ekranında bir şeyi takip etmemiz gerekmiyor, takibi uygulama yapıyor. Kural da diyor ki sadece `user` modu kullanılıyorsa bu anahtar olmamalı.
- `settings-schema` satırını sil, çünkü ayarlar artık uygulamada (bkz. E8).
- `description`'ı yeniden yaz. Eklentinin artık komut çalıştırmadığını ve systemd servisi kurmadığını, bunların hepsini kullanıcının kendisinin kurduğu "Colab Sessions" uygulamasının yaptığını, uygulamanın da Google'ın `colab` aracını kullandığını anlat. Kısa tut.
- `url` ve `donations` kalsın.

**Test:** `gnome-extensions info colabsessions@arda.com` hatasız.

### E2: extension.js'i sadeleştir
- Kapanışta durdurma (autostop) ile ilgili her şeyi sil: `lib/autostop.js` ve `findColab` importları, `_autostopIds`, `_syncAutostop`, `disableAutostop` çağrısı. Bunu artık uygulama yapıyor (`StopOnLogout` ayarı).
- `Main.sessionMode` bağlantısını, `_syncVisible`'ı ve `disable()` içindeki unlock-dialog yorumunu sil, çünkü E1'de kilit ekranı modunu kaldırdık.
- `this.getSettings()` artık gerekmiyor (E8).
- Kalan kısım: `enable()` indicator'ı oluşturup panele koyar, `disable()` de onu yok eder. O kadar.

**Test:** İkon çıkıyor, disable edince kayboluyor. Menü henüz eski haliyle çalışıyor olabilir, sorun değil.

### E3: D-Bus proxy (ui/indicator.js)
- Uygulamaya bağlanan bir proxy oluştur: `Gio.DBusProxy.makeProxyWrapper(xml)` kullan. XML'i `app/io.github.wwardaww.ColabSessions1.xml` dosyasından al ve eklentide bir string olarak tut (ör. yeni bir `dbus.js` dosyasında). Shell içinde dosyayı senkron okuma.
- Proxy'yi indicator içinde **async** oluştur (callback'li constructor). `DO_NOT_AUTO_START` bayrağını koyma, böylece uygulama otomatik başlar.
- `g-properties-changed` sinyaline bağlan ve `destroy()` içinde bağlantıyı kopar.
- Bu görevde eski `Runner` kodu dursun. Sadece `proxy.Status` değerini geçici olarak logla.
- Kaynak: https://gjs.guide/guides/gio/dbus.html#high-level-proxies

**Test:** Logda `ready` görünüyor. Uygulamayı kapatınca hata vermiyor.

### E4: Menüyü uygulamanın verisiyle kur (ui/indicator.js)
- Eski `_refresh`, `_sessions`, `_usage`, `_error`, `_missing`, `_loaded`, `_creating`, `_stopping`, `_scripts`, `_paused` ve `_schedule`/zamanlayıcı kodunun yerini artık proxy'nin özellikleri alıyor: `Sessions`, `Balance`, `UsageRate`, `Status`, `StatusMessage`, `Scripts`. Bunları sil.
- `_buildMenu`, bu özelliklerden menüyü kurmalı ve `g-properties-changed` geldiğinde tekrar çağrılmalı.
- Bir session'ın durumu `state` anahtarından geliyor: `running`, `creating` ya da `stopping`. Script çalışıyorsa `script` anahtarı dolu oluyor.
- Panel sayacı = `Sessions` sayısı.
- Menü açılınca `RefreshRemote()` çağır. Arka plandaki yenilemeyi artık uygulama yapıyor, eklentide zamanlayıcı olmamalı.

**Test:** Sahte colab ile çalışan bir session menüde görünüyor ve sayaç doğru.

### E5: Eylemler (ui/indicator.js)
Eski metotların gövdesini, uygulamanın metotlarını çağıran tek satırlara indir (`...Remote` biçimiyle çağır):

| Eski | Yeni |
|---|---|
| `_newSession(acc)` | `NewSession(acc)`, varsayılan donanım için `''` |
| `_cancelCreate(name)` | `CancelNewSession(name)` |
| `_stop(s)` | `StopSession(s.name \|\| s.endpoint)` |
| `_stopAll()` | `StopAllSessions()` |
| `_runScript(name, path)` | `RunScript(name, dosyaAdı)` |
| `_openInBrowser(name)` | `GetBrowserUrl(name)`, sonra `Gio.AppInfo.launch_default_for_uri` |
| `_signIn()` | `SignIn()` |

- "New session with…" listesini sabit dizi yerine `Accelerators` özelliğinden kur.
- `creating` ve `stopping` durumlarında ve script çalışırken `content-loading-symbolic` ikonunu göster.
- Log açmak için session'ın `log` anahtarını kullan.

**Test:** Yeni session aç (sahte colab'da 3 sn sürer), durdur, tümünü durdur, script çalıştır, logu aç.

### E6: Bildirimler (ui/indicator.js)
- Uygulamanın `Event(kind, session, message)` sinyaline `connectSignal` ile bağlan, `destroy()` içinde `disconnectSignal` ile kopar.
- Her `kind` için `Main.notify` ile kısa bir bildirim göster. Eski koddaki dağınık `notify(...)` çağrılarını sil.

**Test:** Session hazır olunca ve script bitince bildirim geliyor.

### E7: lib/ klasörünü sil
- `lib/cli.js`, `lib/runner.js` ve `lib/autostop.js` artık uygulamada (`app/colab.js`, `app/runner.js`, `app/autostop.js`). Eklentiden tamamen sil.
- Indicator'ın hâlâ kullandığı küçük şeyler varsa (`fmt`, `acceleratorLabel` gibi), sadece gerekenleri indicator'a ya da küçük bir yardımcı dosyaya yaz.
- Eklenti artık hiç subprocess başlatmamalı. `Gio.Subprocess` geçmemeli.

**Test:** `grep -r Subprocess extension.js prefs.js ui` boş. Menüdeki her şey çalışıyor.

### E8: Ayarlar (prefs.js)
- Ayarlar artık uygulamanın D-Bus özellikleri: `ScriptsFolder`, `StartupScript`, `RunStartupScript`, `StopOnLogout`, `DefaultAccelerator`, `HighMem`, `NamePrefix`, `RefreshInterval`. prefs.js içinde de bir proxy oluştur (Gtk tarafında `Gio` serbest). Satırları `settings.bind` yerine bu özelliklere bağla: değer değişince proxy'ye yaz, `g-properties-changed` gelince satırı güncelle.
- "colab path" satırını sil, colab'ı uygulama kendisi buluyor. Onun yerine uygulamanın `Status` ve `StatusMessage` değerlerini gösteren bir satır koy.
- Başlangıç scripti listesini `listFolder` yerine `Scripts` özelliğinden kur.
- `show-count` gibi sadece eklentiyi ilgilendiren bir ayar istersen GSettings'te tutabilirsin. İstemezsen `schemas/` klasörünü tamamen sil (E1'de `settings-schema`'yı da sildik).
- Uygulama yoksa sayfada sadece kurulum talimatı görünsün (E9 ile aynı metin).

**Test:** Ayarı değiştir, `cat ~/.config/colab-sessions/settings.json` ile yansıdığını kontrol et.

### E9: Uygulama kurulu değilse
- Proxy oluşturulamıyorsa (`ServiceUnknown` hatası) menüde "Install the Colab Sessions app" öğesi göster. Tıklanınca kurulum komutunu ve linki gösteren bir pencere açılsın.
- Komut: `curl -fsSL https://github.com/wwardaww/colab-extension/releases/latest/download/install.sh | bash`
- **Kurallar (bunlara uymazsan ret):**
  - Eklenti hiçbir şeyi **kendisi indirmez ve kurmaz**: `curl`, `pip` ya da kurulum scriptini çalıştırmaz, binary taşımaz. Kurallar pip ya da npm kurulumuna bile ancak kullanıcı açıkça tıkladığında izin veriyor. En güvenlisi komutu gösterip kullanıcının çalıştırmasıdır.
  - Komutu panoya kopyalayan bir buton koyarsan, panoyu kullandığını `description` içinde yazmalısın.
  - Linki açmak için `Gio.AppInfo.launch_default_for_uri` kullan.
- Uygulama sonradan kurulursa eklentinin bunu fark etmesi için `Gio.bus_watch_name` kullan. `disable()` içinde `Gio.bus_unwatch_name` ile bırak.
- Eski AI Assistant'taki `InstallDialog` bu işin iyi bir örneği.

**Test:** Uygulamayı kaldırınca (`scripts/install-app.sh --uninstall`) kurulum öğesi çıkıyor. Tekrar kurunca kendiliğinden düzeliyor.

### E10: Temizlik (best practices)
- Gerekmeyen `?.`, `try/catch` ve `typeof` kontrollerini sil (ör. `notify()` içindeki try/catch).
- `refresh.activate = ...` gibi bir metodu üzerine yazma hilesi yerine düz bir çözüm kullan.
- Yorumları kısalt: sadece "neden" sorusunu cevaplayan yorumlar kalsın.
- `GTypeName: 'ColabSessions_Indicator'` kalsın, AI Assistant'la çakışmayı o önlüyor.
- Log sadece hatalar için.

### E11: Çeviri, build, kontrol
- `scripts/update-po.sh` çalıştır, `po/tr.po` içindeki yeni ve değişen metinleri çevir.
- `scripts/build.sh` artık `lib/` ve `schemas/` kopyalamamalı. Bunu düzenle (build scripti zip'e girmiyor, bu görev serbest).
- `shexli` her zip için temiz çıkmalı.
- Zip'e sadece eklenti dosyaları girmeli. `app/`, `tests/`, `docs/`, `.po` ve `.pot` dosyaları girmemeli.
