using System;
using System.IO;
using System.Text;
using Awaken;

static class CheckBinding
{
    static void Reject<T>(Action call) where T : Exception
    {
        try { call(); }
        catch (T) { return; }
        throw new Exception("Expected " + typeof(T).Name);
    }

    static void Main()
    {
        string frame = File.ReadAllText("examples/waist.json");
        var actor = new AwakenPerformance();
        using (actor)
        {
            Reject<ArgumentException>(() => actor.Step("{"));
            Reject<ArgumentException>(() => actor.Step("{}\0"));
            Reject<EncoderFallbackException>(() => actor.Step("\ud800"));
            Reject<ArgumentOutOfRangeException>(() => actor.Step(new string('\u8170', 22000)));
            if (!actor.Step("{}").Contains("\"error\":\"invalid_request\""))
                throw new Exception("Missing protocol error");
            if (!actor.Reset().Contains("\"ok\":true"))
                throw new Exception("Reset failed");
            // The host may preserve its own UTF-8 metadata on the input pose.
            var reply = actor.Step(frame.Replace("\"pose\":{", "\"pose\":{\"label\":\"\u8170\u4fa7\","));
            if (!reply.Contains("\"cue\":\"touch-waist\"") || !reply.Contains("\u8170\u4fa7"))
                throw new Exception("Missing reaction or UTF-8 label");
        }
        actor.Dispose();
        Reject<ObjectDisposedException>(() => actor.Step(frame));
        Console.WriteLine("C# binding passed: touch-waist, UTF-8, bounds, reset and disposal");
    }
}
