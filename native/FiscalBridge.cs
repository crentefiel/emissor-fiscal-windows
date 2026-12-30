using System;
using System.Collections;
using System.Collections.Generic;
using System.Collections.Specialized;
using System.Diagnostics;
using System.Drawing.Printing;
using System.IO;
using System.Net;
using System.Net.Security;
using System.Reflection;
using System.Security.Cryptography;
using System.Security.Cryptography.X509Certificates;
using System.Security.Cryptography.Xml;
using System.Text;
using System.Text.RegularExpressions;
using System.Web.Script.Serialization;
using System.Windows.Forms;
using System.Xml;

[assembly: AssemblyTitle("Emissor Fiscal Bridge")]
[assembly: AssemblyDescription("Ponte Nativa DPAPI, Assinatura XML-DSig, mTLS SEFAZ e Impressao")]
[assembly: AssemblyCompany("David Ferreira")]
[assembly: AssemblyProduct("Emissor Fiscal Windows")]
[assembly: AssemblyVersion("1.0.0.0")]
[assembly: AssemblyFileVersion("1.0.0.0")]

namespace EmissorFiscal.Bridge {
    internal sealed class CustomSignedXml : SignedXml {
        private readonly string _customIdAttr;

        public CustomSignedXml(XmlDocument document, string customIdAttr) : base(document) {
            _customIdAttr = string.IsNullOrEmpty(customIdAttr) ? "Id" : customIdAttr;
        }

        public override XmlElement GetIdElement(XmlDocument document, string idValue) {
            if (document == null || string.IsNullOrEmpty(idValue)) {
                return null;
            }
            XmlElement found = base.GetIdElement(document, idValue);
            if (found != null) {
                return found;
            }
            return FindByIdAttribute(document.DocumentElement, idValue, _customIdAttr);
        }

        private static XmlElement FindByIdAttribute(XmlElement root, string idValue, string customAttr) {
            if (root == null) return null;
            var stack = new Stack<XmlElement>();
            stack.Push(root);
            while (stack.Count > 0) {
                XmlElement el = stack.Pop();
                if (el.HasAttributes) {
                    if (MatchesAttr(el, customAttr, idValue) ||
                        MatchesAttr(el, "Id", idValue) ||
                        MatchesAttr(el, "id", idValue) ||
                        MatchesAttr(el, "ID", idValue)) {
                        return el;
                    }
                }
                for (int i = el.ChildNodes.Count - 1; i >= 0; i--) {
                    XmlElement child = el.ChildNodes[i] as XmlElement;
                    if (child != null) stack.Push(child);
                }
            }
            return null;
        }

        private static bool MatchesAttr(XmlElement el, string attrName, string expected) {
            if (string.IsNullOrEmpty(attrName)) return false;
            string val = el.GetAttribute(attrName);
            return !string.IsNullOrEmpty(val) && string.Equals(val, expected, StringComparison.Ordinal);
        }
    }

    internal static class Program {
        private static readonly byte[] DpapiEntropy = Encoding.UTF8.GetBytes("EmissorFiscalWindows_A1_v1");
        private static readonly Encoding Utf8NoBom = new UTF8Encoding(false);

        [STAThread]
        private static int Main(string[] args) {
            string reqPath = null;
            string resPath = null;

            for (int i = 0; i < args.Length; i++) {
                string a = args[i];
                if (a == "--req" && i + 1 < args.Length) {
                    reqPath = args[++i];
                } else if (a.StartsWith("--req=", StringComparison.OrdinalIgnoreCase)) {
                    reqPath = a.Substring(6);
                } else if (a == "--res" && i + 1 < args.Length) {
                    resPath = args[++i];
                } else if (a.StartsWith("--res=", StringComparison.OrdinalIgnoreCase)) {
                    resPath = a.Substring(6);
                }
            }

            if (string.IsNullOrEmpty(reqPath) || string.IsNullOrEmpty(resPath)) {
                Console.Error.WriteLine("Uso: FiscalBridge.exe --req <req.json> --res <res.json>");
                return 1;
            }

            var serializer = new JavaScriptSerializer { MaxJsonLength = int.MaxValue };
            Dictionary<string, object> response;

            try {
                if (!File.Exists(reqPath)) {
                    throw new FileNotFoundException("Arquivo de requisição não encontrado.", reqPath);
                }
                string reqJson = File.ReadAllText(reqPath, Encoding.UTF8);
                var req = serializer.Deserialize<Dictionary<string, object>>(reqJson);
                if (req == null) {
                    throw new InvalidOperationException("JSON de requisição inválido ou vazio.");
                }
                string action = GetString(req, "action");
                if (string.IsNullOrEmpty(action)) {
                    throw new InvalidOperationException("Campo 'action' obrigatório.");
                }
                response = Dispatch(action, req);
            } catch (Exception ex) {
                response = new Dictionary<string, object> {
                    { "ok", false },
                    { "error", ex.Message }
                };
            }

            try {
                string resDir = Path.GetDirectoryName(Path.GetFullPath(resPath));
                if (!string.IsNullOrEmpty(resDir) && !Directory.Exists(resDir)) {
                    Directory.CreateDirectory(resDir);
                }
                string outJson = serializer.Serialize(response);
                File.WriteAllText(resPath, outJson, Utf8NoBom);
                return 0;
            } catch (Exception writeEx) {
                Console.Error.WriteLine("Falha ao gravar resposta: " + writeEx.Message);
                return 1;
            }
        }

        private static Dictionary<string, object> Dispatch(string action, Dictionary<string, object> req) {
            switch (action) {
                case "inspect-pfx":
                    return HandleInspectPfx(req);
                case "dpapi-protect":
                    return HandleDpapiProtect(req);
                case "dpapi-unprotect":
                    return HandleDpapiUnprotect(req);
                case "sign-xml":
                    return HandleSignXml(req);
                case "rsa-sign-raw":
                    return HandleRsaSignRaw(req);
                case "mtls-request":
                    return HandleMtlsRequest(req);
                case "list-printers":
                    return HandleListPrinters();
                case "clipboard-file":
                    return HandleClipboardFile(req);
                case "make-test-pfx":
                    return HandleMakeTestPfx(req);
                default:
                    throw new NotSupportedException("Ação desconhecida: " + action);
            }
        }

        private static X509Certificate2 LoadCert(string pfxBase64, string password) {
            if (string.IsNullOrWhiteSpace(pfxBase64)) {
                throw new ArgumentException("Certificado PFX (pfxBase64) não informado.");
            }
            string clean = pfxBase64.Trim();
            int commaIdx = clean.IndexOf(',');
            if (clean.StartsWith("data:", StringComparison.OrdinalIgnoreCase) && commaIdx >= 0) {
                clean = clean.Substring(commaIdx + 1).Trim();
            }
            byte[] raw;
            try {
                raw = Convert.FromBase64String(clean);
            } catch (FormatException) {
                throw new ArgumentException("Conteúdo do certificado PFX em Base64 inválido.");
            }
            try {
                return new X509Certificate2(
                    raw,
                    password ?? string.Empty,
                    X509KeyStorageFlags.Exportable | X509KeyStorageFlags.UserKeySet
                );
            } catch (CryptographicException ex) {
                throw new InvalidOperationException("Não foi possível abrir o certificado A1 (verifique a senha ou o arquivo .pfx/.p12): " + ex.Message, ex);
            }
        }

        private static Dictionary<string, object> HandleInspectPfx(Dictionary<string, object> req) {
            string pfxBase64 = GetString(req, "pfxBase64");
            string password = GetString(req, "password");

            X509Certificate2 cert = LoadCert(pfxBase64, password);
            try {
                string cn = ExtractCommonName(cert);
                string cnpj = ExtractCnpj(cert, cn);
                string companyName = ExtractCompanyName(cn);

                DateTime notBeforeUtc = cert.NotBefore.ToUniversalTime();
                DateTime notAfterUtc = cert.NotAfter.ToUniversalTime();
                DateTime nowUtc = DateTime.UtcNow;
                int daysRemaining = (int)Math.Floor((notAfterUtc - nowUtc).TotalDays);
                bool isExpired = nowUtc > notAfterUtc;

                return new Dictionary<string, object> {
                    { "ok", true },
                    { "cnpj", cnpj ?? string.Empty },
                    { "companyName", companyName ?? string.Empty },
                    { "subject", cert.Subject ?? string.Empty },
                    { "issuer", cert.Issuer ?? string.Empty },
                    { "serialNumber", cert.SerialNumber ?? string.Empty },
                    { "thumbprint", cert.Thumbprint ?? string.Empty },
                    { "notBefore", notBeforeUtc.ToString("o") },
                    { "notAfter", notAfterUtc.ToString("o") },
                    { "daysRemaining", daysRemaining },
                    { "isExpired", isExpired },
                    { "hasPrivateKey", cert.HasPrivateKey }
                };
            } finally {
                cert.Reset();
            }
        }

        private static string ExtractCommonName(X509Certificate2 cert) {
            string subject = cert.Subject ?? string.Empty;
            // Match CN="quoted" or CN=unquoted up to comma
            Match m = Regex.Match(subject, @"(?:^|,\s*)CN\s*=\s*(?:""([^""]+)""|([^,]+))", RegexOptions.IgnoreCase);
            if (m.Success) {
                string val = m.Groups[1].Success ? m.Groups[1].Value : m.Groups[2].Value;
                if (!string.IsNullOrWhiteSpace(val)) return val.Trim();
            }
            string simple = cert.GetNameInfo(X509NameType.SimpleName, false);
            return string.IsNullOrWhiteSpace(simple) ? string.Empty : simple.Trim();
        }

        private static string ExtractCompanyName(string cn) {
            if (string.IsNullOrWhiteSpace(cn)) return string.Empty;
            Match m = Regex.Match(cn, @"^(.*?):\s*\d{11,14}\s*$");
            if (m.Success) {
                return m.Groups[1].Value.Trim();
            }
            return cn.Trim();
        }

        private static string ExtractCnpj(X509Certificate2 cert, string cn) {
            // 1. Subject CN=...:12345678000195
            if (!string.IsNullOrEmpty(cn)) {
                Match m = Regex.Match(cn, @":\s*(\d{14})\b");
                if (m.Success) return m.Groups[1].Value;
                Match mAny = Regex.Match(cn, @"(?<!\d)(\d{14})(?!\d)");
                if (mAny.Success) return mAny.Groups[1].Value;
            }

            // 2. SubjectAlternativeName (OID 2.5.29.17) -> ICP-Brasil CNPJ OID 2.16.76.1.3.3
            X509Extension san = cert.Extensions["2.5.29.17"];
            if (san != null && san.RawData != null) {
                string oidCnpj = ExtractIcpBrasilOid21676133(san.RawData);
                if (!string.IsNullOrEmpty(oidCnpj)) return oidCnpj;

                string formatted = san.Format(true) ?? string.Empty;
                Match mSanOid = Regex.Match(formatted, @"2\.16\.76\.1\.3\.3[^\r\n]*?(?<!\d)(\d{14})(?!\d)");
                if (mSanOid.Success) return mSanOid.Groups[1].Value;

                Match mSanAny = Regex.Match(formatted, @"(?<!\d)(\d{14})(?!\d)");
                if (mSanAny.Success) return mSanAny.Groups[1].Value;
            }

            // 3. Fallback anywhere in Subject
            string subj = cert.Subject ?? string.Empty;
            Match mSubj = Regex.Match(subj, @"(?<!\d)(\d{14})(?!\d)");
            if (mSubj.Success) return mSubj.Groups[1].Value;

            return string.Empty;
        }

        private static string ExtractIcpBrasilOid21676133(byte[] raw) {
            // DER encoding of OID 2.16.76.1.3.3: 06 05 60 4C 01 03 03
            byte[] pattern = new byte[] { 0x06, 0x05, 0x60, 0x4C, 0x01, 0x03, 0x03 };
            for (int i = 0; i <= raw.Length - pattern.Length; i++) {
                bool match = true;
                for (int j = 0; j < pattern.Length; j++) {
                    if (raw[i + j] != pattern[j]) {
                        match = false;
                        break;
                    }
                }
                if (!match) continue;

                int start = i + pattern.Length;
                int limit = Math.Min(raw.Length, start + 36);
                int run = 0;
                for (int k = start; k < limit; k++) {
                    byte b = raw[k];
                    if (b >= (byte)'0' && b <= (byte)'9') {
                        run++;
                        if (run == 14) {
                            return Encoding.ASCII.GetString(raw, k - 13, 14);
                        }
                    } else {
                        run = 0;
                    }
                }
            }
            return null;
        }

        private static Dictionary<string, object> HandleDpapiProtect(Dictionary<string, object> req) {
            string plainText = GetString(req, "plainText");
            if (plainText == null) plainText = string.Empty;
            byte[] plainBytes = Encoding.UTF8.GetBytes(plainText);
            byte[] cipherBytes = ProtectedData.Protect(plainBytes, DpapiEntropy, DataProtectionScope.CurrentUser);
            return new Dictionary<string, object> {
                { "ok", true },
                { "cipherBase64", Convert.ToBase64String(cipherBytes) }
            };
        }

        private static Dictionary<string, object> HandleDpapiUnprotect(Dictionary<string, object> req) {
            string cipherBase64 = GetString(req, "cipherBase64");
            if (string.IsNullOrWhiteSpace(cipherBase64)) {
                throw new ArgumentException("Campo 'cipherBase64' obrigatório.");
            }
            byte[] cipherBytes = Convert.FromBase64String(cipherBase64.Trim());
            byte[] plainBytes = ProtectedData.Unprotect(cipherBytes, DpapiEntropy, DataProtectionScope.CurrentUser);
            return new Dictionary<string, object> {
                { "ok", true },
                { "plainText", Encoding.UTF8.GetString(plainBytes) }
            };
        }

        private static RSA GetSigningRsa(X509Certificate2 cert, out bool shouldDispose) {
            shouldDispose = false;
            if (!cert.HasPrivateKey) {
                throw new InvalidOperationException("O certificado informado não possui chave privada.");
            }
            RSA priv = cert.GetRSAPrivateKey();
            if (priv == null) {
                priv = cert.PrivateKey as RSA;
            }
            if (priv == null) {
                throw new InvalidOperationException("Chave privada RSA não encontrada no certificado.");
            }

            // Classic CSP keys (e.g. PROV_RSA_FULL type 1 in ICP-Brasil .pfx) fail SHA-256 unless re-imported into CSP type 24 (PROV_RSA_AES).
            var csp = priv as RSACryptoServiceProvider;
            if (csp != null) {
                if (csp.CspKeyContainerInfo != null && csp.CspKeyContainerInfo.ProviderType == 24) {
                    return csp;
                }
                RSAParameters rsaParams = csp.ExportParameters(true);
                var rsa24 = new RSACryptoServiceProvider(new CspParameters(24));
                try {
                    rsa24.ImportParameters(rsaParams);
                    shouldDispose = true;
                    return rsa24;
                } catch {
                    rsa24.Dispose();
                    throw;
                }
            }

            // RSACng natively supports SHA-1 and SHA-256 without plaintext key export.
            return priv;
        }

        private static Dictionary<string, object> HandleSignXml(Dictionary<string, object> req) {
            string xml = GetString(req, "xml");
            string tagToSign = GetString(req, "tagToSign");
            string idAttribute = GetString(req, "idAttribute", "Id");
            string algorithm = GetString(req, "algorithm", "sha1").ToLowerInvariant();
            string pfxBase64 = GetString(req, "pfxBase64");
            string password = GetString(req, "password");

            if (string.IsNullOrWhiteSpace(xml)) throw new ArgumentException("Campo 'xml' obrigatório.");
            if (string.IsNullOrWhiteSpace(tagToSign)) throw new ArgumentException("Campo 'tagToSign' obrigatório.");
            bool useSha256 = algorithm == "sha256" || algorithm == "rsa-sha256";

            var doc = new XmlDocument { PreserveWhitespace = true };
            doc.LoadXml(xml);

            XmlElement target = FindTagElement(doc, tagToSign);
            if (target == null) {
                throw new InvalidOperationException("Tag <" + tagToSign + "> não encontrada no XML.");
            }

            string idValue = target.GetAttribute(idAttribute);
            if (string.IsNullOrEmpty(idValue)) idValue = target.GetAttribute("Id");
            if (string.IsNullOrEmpty(idValue)) idValue = target.GetAttribute("id");
            if (string.IsNullOrEmpty(idValue)) idValue = target.GetAttribute("ID");
            if (string.IsNullOrEmpty(idValue)) {
                throw new InvalidOperationException("Atributo '" + idAttribute + "' vazio ou ausente em <" + tagToSign + ">.");
            }

            XmlNode parentNode = target.ParentNode;
            if (parentNode == null || parentNode.NodeType == XmlNodeType.Document) {
                parentNode = doc.DocumentElement;
            }

            X509Certificate2 cert = LoadCert(pfxBase64, password);
            RSA signingRsa = null;
            bool disposeRsa = false;
            try {
                signingRsa = GetSigningRsa(cert, out disposeRsa);
                var signedXml = new CustomSignedXml(doc, idAttribute);
                signedXml.SigningKey = signingRsa;

                var reference = new Reference("#" + idValue);
                reference.AddTransform(new XmlDsigEnvelopedSignatureTransform());
                reference.AddTransform(new XmlDsigC14NTransform());
                reference.DigestMethod = useSha256
                    ? "http://www.w3.org/2001/04/xmlenc#sha256"
                    : "http://www.w3.org/2000/09/xmldsig#sha1";
                signedXml.AddReference(reference);

                signedXml.SignedInfo.CanonicalizationMethod = SignedXml.XmlDsigC14NTransformUrl;
                signedXml.SignedInfo.SignatureMethod = useSha256
                    ? "http://www.w3.org/2001/04/xmldsig-more#rsa-sha256"
                    : "http://www.w3.org/2000/09/xmldsig#rsa-sha1";

                var keyInfo = new KeyInfo();
                keyInfo.AddClause(new KeyInfoX509Data(cert));
                signedXml.KeyInfo = keyInfo;

                signedXml.ComputeSignature();
                XmlElement signatureElement = signedXml.GetXml();
                parentNode.AppendChild(doc.ImportNode(signatureElement, true));

                return new Dictionary<string, object> {
                    { "ok", true },
                    { "signedXml", doc.OuterXml },
                    { "digestValue", Convert.ToBase64String(reference.DigestValue) }
                };
            } finally {
                if (disposeRsa && signingRsa != null) signingRsa.Dispose();
                cert.Reset();
            }
        }

        private static XmlElement FindTagElement(XmlDocument doc, string tagToSign) {
            XmlNodeList list = doc.GetElementsByTagName(tagToSign);
            if (list != null && list.Count > 0) {
                return list[0] as XmlElement;
            }
            if (doc.DocumentElement == null) return null;
            var stack = new Stack<XmlElement>();
            stack.Push(doc.DocumentElement);
            while (stack.Count > 0) {
                XmlElement el = stack.Pop();
                if (string.Equals(el.LocalName, tagToSign, StringComparison.Ordinal)) {
                    return el;
                }
                for (int i = el.ChildNodes.Count - 1; i >= 0; i--) {
                    XmlElement child = el.ChildNodes[i] as XmlElement;
                    if (child != null) stack.Push(child);
                }
            }
            return null;
        }

        private static Dictionary<string, object> HandleRsaSignRaw(Dictionary<string, object> req) {
            string data = GetString(req, "data");
            string algorithm = GetString(req, "algorithm", "sha1").ToLowerInvariant();
            string outputEncoding = GetString(req, "outputEncoding", "hex").ToLowerInvariant();
            string pfxBase64 = GetString(req, "pfxBase64");
            string password = GetString(req, "password");

            if (data == null) data = string.Empty;
            bool useSha256 = algorithm == "sha256" || algorithm == "rsa-sha256";

            X509Certificate2 cert = LoadCert(pfxBase64, password);
            RSA signingRsa = null;
            bool disposeRsa = false;
            try {
                signingRsa = GetSigningRsa(cert, out disposeRsa);
                byte[] payload = Encoding.UTF8.GetBytes(data);
                byte[] sig = signingRsa.SignData(
                    payload,
                    useSha256 ? HashAlgorithmName.SHA256 : HashAlgorithmName.SHA1,
                    RSASignaturePadding.Pkcs1
                );
                string encoded = outputEncoding == "base64"
                    ? Convert.ToBase64String(sig)
                    : BitConverter.ToString(sig).Replace("-", "").ToLowerInvariant();
                return new Dictionary<string, object> {
                    { "ok", true },
                    { "signature", encoded }
                };
            } finally {
                if (disposeRsa && signingRsa != null) signingRsa.Dispose();
                cert.Reset();
            }
        }

        private static Dictionary<string, object> HandleMtlsRequest(Dictionary<string, object> req) {
            string url = GetString(req, "url");
            string method = GetString(req, "method", "POST").ToUpperInvariant();
            string contentType = GetString(req, "contentType");
            Dictionary<string, object> headers = GetDict(req, "headers");
            string body = GetString(req, "body", null);
            bool bodyBase64 = GetBool(req, "bodyBase64", false);
            bool responseAsBase64 = GetBool(req, "responseAsBase64", false);
            string pfxBase64 = GetString(req, "pfxBase64", null);
            string password = GetString(req, "password", string.Empty);
            int timeoutMs = GetInt(req, "timeoutMs", 30000);
            if (timeoutMs <= 0) timeoutMs = 30000;

            if (string.IsNullOrWhiteSpace(url)) {
                throw new ArgumentException("Campo 'url' obrigatório.");
            }

            try {
                ServicePointManager.SecurityProtocol = (SecurityProtocolType)12288 | SecurityProtocolType.Tls12;
            } catch {
                ServicePointManager.SecurityProtocol = SecurityProtocolType.Tls12;
            }
            ServicePointManager.Expect100Continue = false;
            ServicePointManager.ServerCertificateValidationCallback = delegate { return true; };

            X509Certificate2 cert = null;
            if (!string.IsNullOrWhiteSpace(pfxBase64)) {
                cert = LoadCert(pfxBase64, password);
            }

            try {
                var webReq = (HttpWebRequest)WebRequest.Create(url);
                webReq.Method = method;
                webReq.Timeout = timeoutMs;
                webReq.ReadWriteTimeout = timeoutMs;
                webReq.ServerCertificateValidationCallback = delegate { return true; };
                if (cert != null) {
                    webReq.ClientCertificates.Add(cert);
                }

                if (!string.IsNullOrWhiteSpace(contentType)) {
                    webReq.ContentType = contentType;
                }

                if (headers != null) {
                    foreach (KeyValuePair<string, object> kv in headers) {
                        if (kv.Value == null) continue;
                        string key = kv.Key;
                        string val = Convert.ToString(kv.Value);
                        if (string.Equals(key, "Content-Type", StringComparison.OrdinalIgnoreCase)) {
                            webReq.ContentType = val;
                        } else if (string.Equals(key, "Accept", StringComparison.OrdinalIgnoreCase)) {
                            webReq.Accept = val;
                        } else if (string.Equals(key, "User-Agent", StringComparison.OrdinalIgnoreCase)) {
                            webReq.UserAgent = val;
                        } else if (string.Equals(key, "Host", StringComparison.OrdinalIgnoreCase)) {
                            webReq.Host = val;
                        } else if (string.Equals(key, "Content-Length", StringComparison.OrdinalIgnoreCase)) {
                            // Managed automatically
                        } else {
                            webReq.Headers[key] = val;
                        }
                    }
                }

                if (body != null && method != "GET" && method != "HEAD") {
                    byte[] payload = bodyBase64 ? Convert.FromBase64String(body) : Encoding.UTF8.GetBytes(body);
                    webReq.ContentLength = payload.Length;
                    using (Stream reqStream = webReq.GetRequestStream()) {
                        reqStream.Write(payload, 0, payload.Length);
                    }
                }

                HttpWebResponse webResp = null;
                try {
                    webResp = (HttpWebResponse)webReq.GetResponse();
                } catch (WebException we) {
                    HttpWebResponse errResp = we.Response as HttpWebResponse;
                    if (errResp != null) {
                        webResp = errResp;
                    } else {
                        throw;
                    }
                }

                using (webResp) {
                    byte[] respBytes;
                    using (Stream respStream = webResp.GetResponseStream())
                    using (var ms = new MemoryStream()) {
                        if (respStream != null) {
                            respStream.CopyTo(ms);
                        }
                        respBytes = ms.ToArray();
                    }

                    string respBody = responseAsBase64
                        ? Convert.ToBase64String(respBytes)
                        : DecodeResponseText(respBytes, webResp.CharacterSet);

                    return new Dictionary<string, object> {
                        { "ok", true },
                        { "statusCode", (int)webResp.StatusCode },
                        { "responseBody", respBody },
                        { "contentType", webResp.ContentType ?? string.Empty }
                    };
                }
            } finally {
                if (cert != null) cert.Reset();
            }
        }

        private static string DecodeResponseText(byte[] bytes, string charset) {
            if (bytes == null || bytes.Length == 0) return string.Empty;
            if (!string.IsNullOrWhiteSpace(charset)) {
                try {
                    return Encoding.GetEncoding(charset.Trim('"')).GetString(bytes);
                } catch {
                    // Fallback to UTF-8
                }
            }
            return Encoding.UTF8.GetString(bytes);
        }

        private static Dictionary<string, object> HandleListPrinters() {
            var printers = new List<string>();
            foreach (string name in PrinterSettings.InstalledPrinters) {
                printers.Add(name);
            }
            string defaultPrinter = string.Empty;
            try {
                var ps = new PrinterSettings();
                if (ps.IsValid) {
                    defaultPrinter = ps.PrinterName ?? string.Empty;
                }
            } catch {
                // Ignore if spooler has no default printer
            }
            return new Dictionary<string, object> {
                { "ok", true },
                { "printers", printers },
                { "defaultPrinter", defaultPrinter }
            };
        }

        private static Dictionary<string, object> HandleClipboardFile(Dictionary<string, object> req) {
            string filePath = GetString(req, "filePath");
            if (string.IsNullOrWhiteSpace(filePath)) {
                throw new ArgumentException("Campo 'filePath' obrigatório.");
            }
            string fullPath = Path.GetFullPath(filePath);
            if (!File.Exists(fullPath)) {
                throw new FileNotFoundException("Arquivo para copiar não encontrado.", fullPath);
            }
            var sc = new StringCollection();
            sc.Add(fullPath);
            var data = new System.Windows.Forms.DataObject();
            data.SetFileDropList(sc);
            Clipboard.SetDataObject(data, true, 25, 80);
            return new Dictionary<string, object> {
                { "ok", true }
            };
        }

        private static Dictionary<string, object> HandleMakeTestPfx(Dictionary<string, object> req) {
            string cn = GetString(req, "cn", "GRAFICA TESTE LTDA:12345678000195");
            string password = GetString(req, "password", "teste");

            string tempPfx = Path.Combine(Path.GetTempPath(), "emissor_test_" + Guid.NewGuid().ToString("N") + ".pfx");
            string psScript = @"
$ErrorActionPreference = 'Stop'
Import-Module Microsoft.PowerShell.Security -ErrorAction SilentlyContinue | Out-Null
Import-Module PKI -ErrorAction SilentlyContinue | Out-Null
if (-not (Get-PSDrive -Name Cert -ErrorAction SilentlyContinue)) {
    New-PSDrive -Name Cert -PSProvider Certificate -Root '\' -ErrorAction Stop | Out-Null
}
$cn = '" + EscapePsSingleQuoted(cn) + @"'
$pwdPlain = '" + EscapePsSingleQuoted(password) + @"'
$outFile = '" + EscapePsSingleQuoted(tempPfx) + @"'
$subject = if ($cn -match '^\s*CN\s*=') { $cn } else { 'CN=' + $cn }
$cert = $null
try {
    $cert = New-SelfSignedCertificate -Subject $subject -CertStoreLocation 'Cert:\CurrentUser\My' -KeyAlgorithm RSA -KeyLength 2048 -KeyExportPolicy Exportable -KeyUsage DigitalSignature,KeyEncipherment -HashAlgorithm SHA256 -NotAfter (Get-Date).AddYears(1)
    $sec = ConvertTo-SecureString -String $pwdPlain -Force -AsPlainText
    Export-PfxCertificate -Cert $cert -FilePath $outFile -Password $sec | Out-Null
} finally {
    if ($cert -and $cert.Thumbprint) {
        Remove-Item -Path ('Cert:\CurrentUser\My\' + $cert.Thumbprint) -Force -ErrorAction SilentlyContinue
    }
}
";
            try {
                string encoded = Convert.ToBase64String(Encoding.Unicode.GetBytes(psScript));
                var psi = new ProcessStartInfo {
                    FileName = "powershell.exe",
                    Arguments = "-NoProfile -NonInteractive -ExecutionPolicy Bypass -EncodedCommand " + encoded,
                    UseShellExecute = false,
                    CreateNoWindow = true,
                    RedirectStandardOutput = true,
                    RedirectStandardError = true
                };
                using (Process proc = Process.Start(psi)) {
                    string stdout = proc.StandardOutput.ReadToEnd();
                    string stderr = proc.StandardError.ReadToEnd();
                    proc.WaitForExit(30000);
                    if (!proc.HasExited) {
                        try { proc.Kill(); } catch { }
                        throw new TimeoutException("Tempo esgotado ao gerar certificado de teste.");
                    }
                    if (proc.ExitCode != 0) {
                        throw new InvalidOperationException("Falha ao gerar certificado de teste: " + (string.IsNullOrWhiteSpace(stderr) ? stdout : stderr));
                    }
                }
                if (!File.Exists(tempPfx)) {
                    throw new FileNotFoundException("Arquivo PFX de teste não foi criado.", tempPfx);
                }
                byte[] pfxBytes = File.ReadAllBytes(tempPfx);
                return new Dictionary<string, object> {
                    { "ok", true },
                    { "pfxBase64", Convert.ToBase64String(pfxBytes) }
                };
            } finally {
                try {
                    if (File.Exists(tempPfx)) File.Delete(tempPfx);
                } catch { }
            }
        }

        private static string EscapePsSingleQuoted(string value) {
            return (value ?? string.Empty).Replace("'", "''");
        }

        private static string GetString(Dictionary<string, object> d, string key, string def = "") {
            object val;
            if (d != null && d.TryGetValue(key, out val) && val != null) {
                return Convert.ToString(val);
            }
            return def;
        }

        private static bool GetBool(Dictionary<string, object> d, string key, bool def) {
            object val;
            if (d != null && d.TryGetValue(key, out val) && val != null) {
                if (val is bool) return (bool)val;
                bool parsed;
                if (bool.TryParse(Convert.ToString(val), out parsed)) return parsed;
            }
            return def;
        }

        private static int GetInt(Dictionary<string, object> d, string key, int def) {
            object val;
            if (d != null && d.TryGetValue(key, out val) && val != null) {
                if (val is int) return (int)val;
                int parsed;
                if (int.TryParse(Convert.ToString(val), out parsed)) return parsed;
            }
            return def;
        }

        private static Dictionary<string, object> GetDict(Dictionary<string, object> d, string key) {
            object val;
            if (d != null && d.TryGetValue(key, out val)) {
                return val as Dictionary<string, object>;
            }
            return null;
        }
    }
}
