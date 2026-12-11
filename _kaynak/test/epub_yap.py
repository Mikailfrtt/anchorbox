# Test için küçük, geçerli bir EPUB üretir (içerik uydurma; sonunda bir <script> vardır, okuyucu onu çalıştırmamalı).
import sys, zipfile
out = sys.argv[1]
import os; os.makedirs(os.path.dirname(out), exist_ok=True)
z = zipfile.ZipFile(out, 'w')
z.writestr(zipfile.ZipInfo('mimetype'), 'application/epub+zip', compress_type=zipfile.ZIP_STORED)
z.writestr('META-INF/container.xml', '<?xml version="1.0"?><container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container"><rootfiles><rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/></rootfiles></container>')
z.writestr('OEBPS/content.opf', '''<?xml version="1.0" encoding="utf-8"?><package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="id"><metadata xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:identifier id="id">demo-1</dc:identifier><dc:title>Denizin Sesi</dc:title><dc:creator>Uydurma Yazar</dc:creator><dc:language>tr</dc:language></metadata>
<manifest><item id="c1" href="text/bolum1.xhtml" media-type="application/xhtml+xml"/><item id="c2" href="text/bolum2.xhtml" media-type="application/xhtml+xml"/><item id="css" href="style.css" media-type="text/css"/></manifest><spine><itemref idref="c1"/><itemref idref="c2"/></spine></package>''')
z.writestr('OEBPS/style.css', 'h1{font-size:1.6em}')
for i, (t, p) in enumerate([('Birinci Bölüm: Liman', 'Gemi sabah erkenden limandan ayrıldı. Rüzgâr hafifti, deniz çarşaf gibiydi.'), ('İkinci Bölüm: Açık deniz', 'Üçüncü gün ufukta ilk fırtına bulutları belirdi. Mürettebat güverteyi bağladı.')], 1):
    body = ''.join(f'<p>{p} {p} {p}</p>' for _ in range(12))
    z.writestr(f'OEBPS/text/bolum{i}.xhtml', f'<?xml version="1.0" encoding="utf-8"?><html xmlns="http://www.w3.org/1999/xhtml"><head><title>{t}</title><link rel="stylesheet" href="../style.css"/></head><body><h1>{t}</h1>{body}<script>document.title="BETIK CALISTI"</script></body></html>')
z.close(); print('ok', out)
