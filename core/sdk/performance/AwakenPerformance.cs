// SPDX-FileCopyrightText: 2026 honxi1
// SPDX-License-Identifier: MIT

using System;
using System.Runtime.InteropServices;
using System.Text;

namespace Awaken
{
    // One instance per character. Pass JSON from the host's own serializer.
    public sealed class AwakenPerformance : IDisposable
    {
        const string Library = "AwakenPerformance";
        const int MaxInput = 65536, MaxOutput = 1048576;
        static readonly Encoding Utf8 = new UTF8Encoding(false, true);
        readonly object gate = new object();
        readonly Instance actor = new Instance();
        byte[] input = new byte[0], output = new byte[0];

        [DllImport(Library, CallingConvention = CallingConvention.Cdecl, ExactSpelling = true)]
        static extern IntPtr ap_create(uint abi);

        [DllImport(Library, CallingConvention = CallingConvention.Cdecl, ExactSpelling = true)]
        static extern int ap_step(IntPtr handle, [In] byte[] data, uint bytes,
                                  out IntPtr reply, out uint size);

        [DllImport(Library, CallingConvention = CallingConvention.Cdecl, ExactSpelling = true)]
        static extern void ap_destroy(IntPtr handle);

        sealed class Instance : SafeHandle
        {
            internal Instance() : base(IntPtr.Zero, true)
            {
                SetHandle(ap_create(1));
                if (IsInvalid) throw new InvalidOperationException("Cannot create AwakenPerformance ABI 1 instance.");
            }

            public override bool IsInvalid { get { return handle == IntPtr.Zero; } }

            protected override bool ReleaseHandle()
            {
                ap_destroy(handle);
                return true;
            }
        }

        public string Reset()
        {
            return Step("{\"v\":1,\"op\":\"reset\"}");
        }

        // Protocol errors are returned as JSON. Transport errors throw.
        public string Step(string json)
        {
            lock (gate)
            {
                if (actor.IsClosed) throw new ObjectDisposedException("AwakenPerformance");
                if (json == null) throw new ArgumentNullException("json");
                if (json.Length == 0 || json.Length > MaxInput || json.IndexOf('\0') >= 0)
                    throw new ArgumentException("Expected one JSON object without a NUL.", "json");
                int n = Utf8.GetByteCount(json);
                if (n > MaxInput) throw new ArgumentOutOfRangeException("json", "Input exceeds 65536 UTF-8 bytes.");
                if (input.Length < n) input = new byte[Math.Min(MaxInput, n * 2)];
                Utf8.GetBytes(json, 0, json.Length, input, 0);
                try
                {
                    IntPtr reply;
                    uint size;
                    int rc = ap_step(actor.DangerousGetHandle(), input, (uint)n, out reply, out size);
                    if (rc == -1) throw new ArgumentException("Invalid JSON request.", "json");
                    if (rc != 0 || reply == IntPtr.Zero || size == 0 || size > MaxOutput)
                    {
                        actor.Dispose();
                        throw new InvalidOperationException("AwakenPerformance runtime failed (code " + rc + ").");
                    }
                    int length = (int)size;
                    if (output.Length < length) output = new byte[Math.Min(MaxOutput, length * 2)];
                    Marshal.Copy(reply, output, 0, length);
                    return Utf8.GetString(output, 0, length);
                }
                finally
                {
                    // The returned byte range is borrowed from this instance.
                    GC.KeepAlive(actor);
                }
            }
        }

        public void Dispose()
        {
            lock (gate) actor.Dispose();
        }
    }
}
