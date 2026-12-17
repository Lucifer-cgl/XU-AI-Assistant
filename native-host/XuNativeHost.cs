using System;
using System.Diagnostics;
using System.IO;
using System.Net;
using System.Text;
using System.Text.RegularExpressions;
using System.Threading;

namespace XuAssistant.NativeHost
{
    internal static class Program
    {
        private static readonly object LogLock = new object();
        private static Stream _stdin;
        private static Stream _stdout;
        private static Process _service;
        private static bool _owned;
        private static string _hostDirectory;
        private static string _projectRoot;
        private static string _logPath;

        private static int Main()
        {
            try
            {
                _hostDirectory = AppDomain.CurrentDomain.BaseDirectory.TrimEnd(Path.DirectorySeparatorChar);
                _projectRoot = ResolveProjectRoot();
                _logPath = Path.Combine(_hostDirectory, "service.log");
                _stdin = Console.OpenStandardInput();
                _stdout = Console.OpenStandardOutput();
                _owned = false;
                try
                {
                    while (true)
                    {
                        string message = ReadMessage();
                        if (message == null) break;
                        string command = ReadCommand(message);
                        if (command == "start")
                        {
                            bool started = false;
                            string error = "";
                            bool ok = EnsureService(out started, out error);
                            if (ok)
                            {
                                WriteMessage("{\"ok\":true,\"started\":" + (started ? "true" : "false")
                                    + ",\"alreadyRunning\":" + (started ? "false" : "true") + "}");
                            }
                            else
                            {
                                WriteMessage("{\"ok\":false,\"error\":\"" + JsonEscape(error) + "\"}");
                            }
                        }
                        else if (command == "ping")
                        {
                            WriteMessage("{\"ok\":true}");
                        }
                        else if (command == "stop")
                        {
                            StopOwnedService();
                            WriteMessage("{\"ok\":true}");
                        }
                        else
                        {
                            WriteMessage("{\"ok\":false,\"error\":\"unknown command\"}");
                        }
                    }
                }
                finally
                {
                    StopOwnedService();
                }
                return 0;
            }
            catch (Exception error)
            {
                Log("Host fatal: " + error.ToString());
                return 1;
            }
        }

        private static string ResolveProjectRoot()
        {
            string projectRootFile = Path.Combine(_hostDirectory, "project-root.txt");
            if (File.Exists(projectRootFile))
            {
                string configured = File.ReadAllText(projectRootFile).Trim();
                if (!string.IsNullOrEmpty(configured) && Directory.Exists(configured))
                {
                    return Path.GetFullPath(configured);
                }
            }
            return Path.GetFullPath(Path.Combine(_hostDirectory, ".."));
        }

        private static string ReadCommand(string message)
        {
            Match match = Regex.Match(message, "\"command\"\\s*:\\s*\"([^\"]+)\"");
            return match.Success ? match.Groups[1].Value : "";
        }

        private static string ReadMessage()
        {
            byte[] lengthBytes = ReadExact(4);
            if (lengthBytes == null) return null;
            int length = lengthBytes[0] | (lengthBytes[1] << 8) | (lengthBytes[2] << 16) | (lengthBytes[3] << 24);
            if (length <= 0 || length > 1024 * 1024) throw new InvalidDataException("invalid native message length");
            byte[] payload = ReadExact(length);
            if (payload == null) return null;
            return Encoding.UTF8.GetString(payload);
        }

        private static byte[] ReadExact(int size)
        {
            byte[] buffer = new byte[size];
            int offset = 0;
            while (offset < size)
            {
                int read = _stdin.Read(buffer, offset, size - offset);
                if (read <= 0)
                {
                    if (offset == 0) return null;
                    throw new EndOfStreamException("truncated native message");
                }
                offset += read;
            }
            return buffer;
        }

        private static void WriteMessage(string message)
        {
            byte[] payload = Encoding.UTF8.GetBytes(message);
            byte[] prefix = new byte[] {
                (byte)(payload.Length & 0xFF),
                (byte)((payload.Length >> 8) & 0xFF),
                (byte)((payload.Length >> 16) & 0xFF),
                (byte)((payload.Length >> 24) & 0xFF)
            };
            _stdout.Write(prefix, 0, prefix.Length);
            _stdout.Write(payload, 0, payload.Length);
            _stdout.Flush();
        }

        private static bool EnsureService(out bool started, out string error)
        {
            started = false;
            error = "";
            if (IsHealthy())
            {
                _owned = false;
                return true;
            }

            string nodePath = ResolveNodePath();
            if (string.IsNullOrEmpty(nodePath))
            {
                error = "找不到 Node.js（node.exe）。请先安装 Node.js，或运行 native-host\\install-native-host.cmd 写入 Node 路径。";
                return false;
            }
            string serverPath = Path.Combine(_projectRoot, "server", "src", "index.mjs");
            if (!File.Exists(serverPath))
            {
                error = "找不到本地服务入口：" + serverPath;
                return false;
            }

            try
            {
                ProcessStartInfo info = new ProcessStartInfo();
                info.FileName = nodePath;
                info.Arguments = "\"" + serverPath + "\"";
                info.WorkingDirectory = _projectRoot;
                info.UseShellExecute = false;
                info.CreateNoWindow = true;
                info.WindowStyle = ProcessWindowStyle.Hidden;
                info.RedirectStandardOutput = true;
                info.RedirectStandardError = true;
                info.StandardOutputEncoding = Encoding.UTF8;
                info.StandardErrorEncoding = Encoding.UTF8;
                _service = new Process();
                _service.StartInfo = info;
                _service.OutputDataReceived += delegate(object sender, DataReceivedEventArgs args)
                {
                    if (args.Data != null) Log("[service] " + args.Data);
                };
                _service.ErrorDataReceived += delegate(object sender, DataReceivedEventArgs args)
                {
                    if (args.Data != null) Log("[service:err] " + args.Data);
                };
                _service.Start();
                _service.BeginOutputReadLine();
                _service.BeginErrorReadLine();
                _owned = true;
                started = true;
                Log("Started hidden local service pid=" + _service.Id);
            }
            catch (Exception startError)
            {
                _owned = false;
                error = "启动本地服务失败：" + startError.Message;
                return false;
            }

            DateTime deadline = DateTime.UtcNow.AddSeconds(25);
            while (DateTime.UtcNow < deadline)
            {
                if (IsHealthy())
                {
                    Log("Local service is healthy");
                    return true;
                }
                if (_service != null && _service.HasExited)
                {
                    error = "本地服务启动后提前退出，退出码 " + _service.ExitCode + "。请查看 service.log。";
                    StopOwnedService();
                    return false;
                }
                Thread.Sleep(200);
            }
            error = "本地服务启动超时。请查看 service.log。";
            StopOwnedService();
            return false;
        }

        private static bool IsHealthy()
        {
            try
            {
                HttpWebRequest request = (HttpWebRequest)WebRequest.Create("http://127.0.0.1:8787/api/health");
                request.Method = "GET";
                request.Timeout = 1200;
                request.ReadWriteTimeout = 1200;
                request.Proxy = null;
                using (HttpWebResponse response = (HttpWebResponse)request.GetResponse())
                {
                    return response.StatusCode == HttpStatusCode.OK;
                }
            }
            catch
            {
                return false;
            }
        }

        private static string ResolveNodePath()
        {
            string pathFile = Path.Combine(_hostDirectory, "node-path.txt");
            if (File.Exists(pathFile))
            {
                string configured = File.ReadAllText(pathFile).Trim();
                if (!string.IsNullOrEmpty(configured) && File.Exists(configured)) return configured;
            }
            string environmentPath = Environment.GetEnvironmentVariable("PATH") ?? "";
            foreach (string directory in environmentPath.Split(Path.PathSeparator))
            {
                if (string.IsNullOrWhiteSpace(directory)) continue;
                string candidate = Path.Combine(directory.Trim(), "node.exe");
                if (File.Exists(candidate)) return candidate;
            }
            return null;
        }

        private static void StopOwnedService()
        {
            if (!_owned || _service == null) return;
            Process service = _service;
            _service = null;
            _owned = false;
            try
            {
                if (!service.HasExited)
                {
                    Log("Stopping hidden local service pid=" + service.Id);
                    ProcessStartInfo info = new ProcessStartInfo();
                    info.FileName = "taskkill.exe";
                    info.Arguments = "/PID " + service.Id + " /T /F";
                    info.UseShellExecute = false;
                    info.CreateNoWindow = true;
                    info.RedirectStandardOutput = true;
                    info.RedirectStandardError = true;
                    using (Process killer = Process.Start(info))
                    {
                        if (killer != null)
                        {
                            killer.StandardOutput.ReadToEnd();
                            killer.StandardError.ReadToEnd();
                            killer.WaitForExit(5000);
                        }
                    }
                }
            }
            catch (Exception error)
            {
                Log("Failed to stop service cleanly: " + error.Message);
                try
                {
                    if (!service.HasExited) service.Kill();
                }
                catch
                {
                    // The process may already be gone.
                }
            }
        }

        private static void Log(string message)
        {
            try
            {
                string directory = Path.GetDirectoryName(_logPath);
                if (!string.IsNullOrEmpty(directory) && !Directory.Exists(directory))
                {
                    Directory.CreateDirectory(directory);
                }
                lock (LogLock)
                {
                    File.AppendAllText(
                        _logPath,
                        DateTime.Now.ToString("yyyy-MM-dd HH:mm:ss") + " " + message + Environment.NewLine,
                        Encoding.UTF8);
                }
            }
            catch
            {
                // Logging must never break the native messaging protocol.
            }
        }

        private static string JsonEscape(string value)
        {
            if (value == null) return "";
            return value
                .Replace("\\", "\\\\")
                .Replace("\"", "\\\"")
                .Replace("\r", "\\r")
                .Replace("\n", "\\n");
        }
    }
}
