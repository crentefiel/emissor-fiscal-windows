using System;
using System.Diagnostics;
using System.IO;
using System.Net;
using System.Reflection;
using System.Threading;
using System.Windows.Forms;

[assembly: AssemblyTitle("Emissor Fiscal")]
[assembly: AssemblyDescription("Emissor Fiscal Desktop para Windows")]
[assembly: AssemblyCompany("David Ferreira")]
[assembly: AssemblyProduct("Emissor Fiscal Windows")]
[assembly: AssemblyVersion("1.0.0.0")]
[assembly: AssemblyFileVersion("1.0.0.0")]

namespace EmissorFiscal.Launcher {
    internal static class Program {
        private const string BaseUrl = "http://127.0.0.1:45820";
        private const string HealthUrl = "http://127.0.0.1:45820/api/health";
        private const string MutexName = @"Global\EmissorFiscalWindowsApp";

        [STAThread]
        private static int Main() {
            string appDir = AppDomain.CurrentDomain.BaseDirectory.TrimEnd(Path.DirectorySeparatorChar, Path.AltDirectorySeparatorChar);
            string serverScript = Path.Combine(appDir, "src", "server", "server.mjs");
            string storageRoot = ResolveStorageRoot(appDir);
            string dataDir = Path.Combine(storageRoot, "data");
            string profileDir = Path.Combine(dataDir, "ui-profile");

            bool createdNew = false;
            Mutex mutex = null;
            try {
                try {
                    mutex = new Mutex(true, MutexName, out createdNew);
                } catch (UnauthorizedAccessException) {
                    mutex = new Mutex(true, @"Local\EmissorFiscalWindowsApp", out createdNew);
                }

                if (!createdNew) {
                    LaunchBrowserWindow(appDir, profileDir, false);
                    return 0;
                }

                Process spawnedNode = null;
                try {
                    if (!IsHealthOk(1000)) {
                        string nodePath = FindNodeExe(appDir);
                        if (string.IsNullOrEmpty(nodePath)) {
                            MessageBox.Show(
                                "Node.js (node.exe) não foi encontrado na pasta runtime nem no PATH.\n\nReinstale o Emissor Fiscal ou instale o Node.js 22+.",
                                "Emissor Fiscal",
                                MessageBoxButtons.OK,
                                MessageBoxIcon.Error
                            );
                            return 1;
                        }

                        if (!File.Exists(serverScript)) {
                            MessageBox.Show(
                                "Arquivo do servidor não encontrado:\n" + serverScript,
                                "Emissor Fiscal",
                                MessageBoxButtons.OK,
                                MessageBoxIcon.Error
                            );
                            return 1;
                        }

                        var psi = new ProcessStartInfo {
                            FileName = nodePath,
                            Arguments = "\"" + serverScript + "\"",
                            WorkingDirectory = appDir,
                            UseShellExecute = false,
                            CreateNoWindow = true,
                            WindowStyle = ProcessWindowStyle.Hidden
                        };
                        psi.EnvironmentVariables["EMISSOR_BASE_DIR"] = appDir;
                        psi.EnvironmentVariables["EMISSOR_STORAGE_DIR"] = storageRoot;
                        psi.EnvironmentVariables["EMISSOR_DATA_DIR"] = dataDir;

                        spawnedNode = Process.Start(psi);

                        if (!WaitForHealth(spawnedNode, 15000)) {
                            StopProcessSafe(spawnedNode);
                            MessageBox.Show(
                                "O servidor local do Emissor Fiscal não respondeu em http://127.0.0.1:45820/api/health dentro de 15 segundos.",
                                "Emissor Fiscal",
                                MessageBoxButtons.OK,
                                MessageBoxIcon.Error
                            );
                            return 1;
                        }
                    }

                    LaunchBrowserWindow(appDir, profileDir, true);
                    return 0;
                } catch (Exception ex) {
                    MessageBox.Show(
                        "Erro ao iniciar o Emissor Fiscal:\n" + ex.Message,
                        "Emissor Fiscal",
                        MessageBoxButtons.OK,
                        MessageBoxIcon.Error
                    );
                    return 1;
                } finally {
                    StopProcessSafe(spawnedNode);
                }
            } finally {
                if (mutex != null) {
                    if (createdNew) {
                        try { mutex.ReleaseMutex(); } catch { }
                    }
                    mutex.Dispose();
                }
            }
        }

        private static string ResolveStorageRoot(string appDir) {
            string envStorage = Environment.GetEnvironmentVariable("EMISSOR_STORAGE_DIR");
            if (!string.IsNullOrWhiteSpace(envStorage)) {
                return envStorage.Trim();
            }

            if (!IsProtectedProgramFilesPath(appDir) && CanWriteToDataDir(appDir)) {
                return appDir;
            }

            return Path.Combine(
                Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),
                "EmissorFiscal"
            );
        }

        private static bool IsProtectedProgramFilesPath(string dirPath) {
            string normalized = Path.GetFullPath(dirPath).TrimEnd(Path.DirectorySeparatorChar).ToLowerInvariant();
            string[] roots = new[] {
                Environment.GetEnvironmentVariable("ProgramFiles"),
                Environment.GetEnvironmentVariable("ProgramFiles(x86)"),
                Environment.GetEnvironmentVariable("ProgramW6432")
            };
            foreach (string root in roots) {
                if (string.IsNullOrWhiteSpace(root)) continue;
                string pf = Path.GetFullPath(root).TrimEnd(Path.DirectorySeparatorChar).ToLowerInvariant();
                if (normalized == pf || normalized.StartsWith(pf + Path.DirectorySeparatorChar, StringComparison.Ordinal)) {
                    return true;
                }
            }
            return false;
        }

        private static bool CanWriteToDataDir(string baseDir) {
            string probePath = null;
            try {
                string testDir = Path.Combine(baseDir, "data");
                Directory.CreateDirectory(testDir);
                probePath = Path.Combine(testDir, ".write-test-" + Guid.NewGuid().ToString("N"));
                File.WriteAllText(probePath, "ok");
                return true;
            } catch {
                return false;
            } finally {
                if (probePath != null) {
                    try { File.Delete(probePath); } catch { }
                }
            }
        }

        private static void LaunchBrowserWindow(string appDir, string profileDir, bool waitForExit) {
            try {
                if (!Directory.Exists(profileDir)) {
                    Directory.CreateDirectory(profileDir);
                }
            } catch {
                // Non-fatal; Edge will create if possible
            }

            string edgePath = FindEdgeExe();
            if (!string.IsNullOrEmpty(edgePath)) {
                string args = string.Format(
                    "--app={0} --user-data-dir=\"{1}\" --window-size=1380,880 --no-first-run --disable-features=Translate",
                    BaseUrl,
                    profileDir
                );
                var psi = new ProcessStartInfo {
                    FileName = edgePath,
                    Arguments = args,
                    WorkingDirectory = appDir,
                    UseShellExecute = false
                };
                Stopwatch sw = Stopwatch.StartNew();
                using (Process edgeProc = Process.Start(psi)) {
                    if (waitForExit && edgeProc != null) {
                        edgeProc.WaitForExit();
                    }
                }
                if (waitForExit) {
                    if (sw.ElapsedMilliseconds < 5000) {
                        Thread.Sleep(2500);
                    }
                    while (IsProfileLocked(profileDir)) {
                        Thread.Sleep(1500);
                    }
                }
            } else {
                using (Process proc = Process.Start(new ProcessStartInfo { FileName = BaseUrl, UseShellExecute = true })) {
                    if (waitForExit && proc != null) {
                        proc.WaitForExit();
                    }
                }
            }
        }

        private static bool IsProfileLocked(string profileDir) {
            string lockFile = Path.Combine(profileDir, "lockfile");
            if (!File.Exists(lockFile)) {
                return false;
            }
            try {
                using (FileStream fs = File.Open(lockFile, FileMode.Open, FileAccess.ReadWrite, FileShare.None)) {
                    return false;
                }
            } catch (IOException) {
                return true;
            } catch {
                return false;
            }
        }

        private static bool WaitForHealth(Process nodeProc, int timeoutMs) {
            Stopwatch sw = Stopwatch.StartNew();
            while (sw.ElapsedMilliseconds < timeoutMs) {
                if (nodeProc != null && nodeProc.HasExited) {
                    return false;
                }
                if (IsHealthOk(800)) {
                    return true;
                }
                Thread.Sleep(200);
            }
            return IsHealthOk(800);
        }

        private static bool IsHealthOk(int timeoutMs) {
            try {
                var req = (HttpWebRequest)WebRequest.Create(HealthUrl);
                req.Method = "GET";
                req.Timeout = timeoutMs;
                req.ReadWriteTimeout = timeoutMs;
                using (var resp = (HttpWebResponse)req.GetResponse()) {
                    int code = (int)resp.StatusCode;
                    return code >= 200 && code < 300;
                }
            } catch {
                return false;
            }
        }

        private static string FindNodeExe(string appDir) {
            string[] bundled = new[] {
                Path.Combine(appDir, "runtime", "node.exe"),
                Path.Combine(appDir, "node.exe")
            };
            foreach (string b in bundled) {
                if (File.Exists(b)) return b;
            }

            string pathEnv = Environment.GetEnvironmentVariable("PATH") ?? string.Empty;
            string[] pathDirs = pathEnv.Split(new[] { ';' }, StringSplitOptions.RemoveEmptyEntries);
            foreach (string rawDir in pathDirs) {
                try {
                    string dir = rawDir.Trim().Trim('"');
                    if (string.IsNullOrEmpty(dir)) continue;
                    string candidate = Path.Combine(dir, "node.exe");
                    if (File.Exists(candidate)) return candidate;
                } catch { }
            }

            string[] fallbacks = new[] {
                @"C:\Program Files\nodejs\node.exe",
                @"C:\Program Files (x86)\nodejs\node.exe",
                Environment.ExpandEnvironmentVariables(@"%LOCALAPPDATA%\Programs\nodejs\node.exe"),
                @"D:\DevTools\NodeJS\node.exe"
            };
            foreach (string fb in fallbacks) {
                if (!string.IsNullOrEmpty(fb) && File.Exists(fb)) return fb;
            }
            return null;
        }

        private static string FindEdgeExe() {
            string[] candidates = new[] {
                @"C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe",
                @"C:\Program Files\Microsoft\Edge\Application\msedge.exe"
            };
            foreach (string c in candidates) {
                if (File.Exists(c)) return c;
            }
            return null;
        }

        private static void StopProcessSafe(Process proc) {
            if (proc == null) return;
            try {
                if (!proc.HasExited) {
                    proc.Kill();
                    proc.WaitForExit(3000);
                }
            } catch {
                // Ignore cleanup errors
            } finally {
                proc.Dispose();
            }
        }
    }
}
