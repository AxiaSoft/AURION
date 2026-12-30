using System.Drawing;
using System.Windows.Forms;

namespace Aurion.Shell;

/// <summary>
/// What a trader sees when they remove AURION.
///
/// Windows' own uninstall experience for an MSI is a progress bar with no
/// name on it, and before that a yes/no box that cannot explain anything.
/// The one decision that actually matters here - whether four years of
/// trade history goes with the application - is not a decision Windows has
/// any way to ask about, and it is not one to get wrong silently.
///
/// So this asks it, in the product's own language, and defaults to keeping
/// the data.
/// </summary>
internal sealed class UninstallWindow : BrandForm
{
    private readonly string _productCode;
    private readonly string _installFolder;

    private readonly BrandLabel _title = new();
    private readonly BrandLabel _lead = new();
    private readonly BrandLabel _status = new();
    private readonly ChoiceCard _keep;
    private readonly ChoiceCard _wipe;
    private readonly BrandButton _remove = new();
    private readonly BrandButton _cancel = new();
    private readonly CloseGlyph _close = new();
    private readonly Hairline _rule = new();
    private readonly SweepBar _bar = new();

    private bool _busy;
    private bool _done;
    private bool _wiped;
    // Empty means the post-MSI sweep reached its promised final state. A
    // non-empty sentence is shown in the goodbye screen: Windows Installer
    // may have removed the registered product while antivirus or Explorer
    // still holds a stray file, and claiming "nothing left behind" then
    // would turn a real cleanup problem into a silent lie.
    private string _cleanupNote = "";

    public UninstallWindow(string productCode, string installFolder)
        : base("Remove AURION", 620, 480)
    {
        _productCode = productCode;
        _installFolder = installFolder;

        _keep = new ChoiceCard(
            "Keep my licence",
            "Only the activation licence remains. Settings, trade history, exports "
            + "and custom strategies are permanently removed with the app.");
        _wipe = new ChoiceCard(
            "Remove everything",
            "Deletes the app, licence and every AURION file in this folder. "
            + "This cannot be undone.");

        Build();
        _keep.Selected = true;
    }

    protected override void PaintBrand(Graphics g, int w, int h)
    {
        if (Mark is null) return;

        // Smaller than the wizard's, and off to the side: this window is
        // about a decision, not about the product.
        const int size = 40;
        Aurora.Halo(g, 40 + size / 2f, 44 + size / 2f, size * 0.7f);
        g.DrawImage(Mark, new RectangleF(40, 44, size, size));
    }

    private void Build()
    {
        _close.Location = new Point(ClientSize.Width - 46, 14);
        _close.Click += (_, _) => TryClose();
        Controls.Add(_close);

        _rule.Location = new Point(40, ClientSize.Height - 92);
        _rule.Size = new Size(ClientSize.Width - 80, 1);
        Controls.Add(_rule);

        _title.Text = "Remove AURION?";
        _title.Font = Brand.Title;
        _title.ForeColor = Brand.Ink;
        _title.Location = new Point(96, 46);
        _title.Size = new Size(ClientSize.Width - 144, 34);
        Controls.Add(_title);
        DragFrom(_title);

        _lead.Text = "AURION will stop running and be removed from this computer.";
        _lead.Font = Brand.Body;
        _lead.ForeColor = Brand.Muted;
        _lead.Location = new Point(42, 90);
        _lead.Size = new Size(ClientSize.Width - 84, 24);
        Controls.Add(_lead);
        DragFrom(_lead);

        _keep.Location = new Point(40, 128);
        _keep.Size = new Size(ClientSize.Width - 80, 84);
        _keep.Click += (_, _) => Choose(keep: true);
        Controls.Add(_keep);

        _wipe.Location = new Point(40, 222);
        _wipe.Size = new Size(ClientSize.Width - 80, 84);
        _wipe.Click += (_, _) => Choose(keep: false);
        Controls.Add(_wipe);

        _bar.Location = new Point(40, 326);
        _bar.Size = new Size(ClientSize.Width - 80, 4);
        _bar.Visible = false;
        Controls.Add(_bar);

        _status.Font = Brand.Small;
        _status.ForeColor = Brand.Muted;
        _status.Location = new Point(42, 340);
        _status.Size = new Size(ClientSize.Width - 84, 34);
        Controls.Add(_status);

        _cancel.Text = "Keep AURION";
        _cancel.RightAligned = true;

        _cancel.Click += (_, _) => { if (!_busy) Close(); };
        Controls.Add(_cancel);

        _remove.Text = "Remove";
        _remove.RightAligned = true;
        _remove.Primary = true;
        _remove.Destructive = true;

        _remove.Click += async (_, _) => await RemoveAsync();
        Controls.Add(_remove);

        // Escape is the safe answer here, so it is the one bound.
        KeyDown += (_, e) => { if (e.KeyCode == Keys.Escape) TryClose(); };

        LayOutActions();

        var order = new Control[] { _keep, _wipe, _cancel, _remove, _close };
        for (var i = 0; i < order.Length; i++) order[i].TabIndex = i;
    }

    protected override void OnShown(EventArgs e)
    {
        base.OnShown(e);
        // Focus starts on the safe answer, not on Remove. Enter should
        // not be able to delete a trade history by accident.
        _cancel.Focus();
    }

    /// <summary>Put the two actions against the right margin, sized to fit.</summary>
    private void LayOutActions()
    {
        var y = ClientSize.Height - 70;

        _remove.FitToText();
        _remove.Location = new Point(ClientSize.Width - 44 - _remove.Width, y);

        _cancel.FitToText();
        _cancel.Location = new Point(_remove.Left - 12 - _cancel.Width, y);
    }

    private void TryClose()
    {
        if (_done) { Close(); return; }

        var leaving = _busy
            ? Ask.Show(this, "Stop removing AURION?",
                "Windows Installer is part-way through. Stopping now can leave "
                + "AURION half-removed and needing a repair before it can be "
                + "uninstalled properly.",
                "Stop anyway", "Keep removing", destructive: true)
            : Ask.Show(this, "Leave this alone?",
                "AURION has not been touched. Nothing on this computer has changed.",
                "Leave it installed", "Stay");

        if (leaving) Close();
    }

    private void Choose(bool keep)
    {
        if (_busy) return;
        _keep.Selected = keep;
        _wipe.Selected = !keep;
        _remove.Destructive = !keep;
        _remove.Text = keep ? "Remove" : "Remove everything";
        LayOutActions();
    }

    private async Task RemoveAsync()
    {
        if (_busy) return;
        _busy = true;

        _keep.Enabled = _wipe.Enabled = false;
        _remove.Enabled = _cancel.Enabled = false;
        _remove.Invalidate();
        _cancel.Invalidate();

        _title.Text = "Removing AURION";
        _lead.Text = "This usually takes under a minute.";
        _lead.Fit(2);
        _bar.Visible = true;
        _bar.Start();

        var log = Path.Combine(Path.GetTempPath(), "AURION-uninstall.log");
        var say = new Progress<string>(text => _status.Text = text);

        // AURION_REMOVE_DATA is read by AurionRemoveUserData in Actions.wxs.
        // The default is to keep everything, so the property is only passed
        // when the user has actually asked for the data to go.
        _wiped = _wipe.Selected;
        var extra = _wiped ? " AURION_REMOVE_DATA=all" : "";

        try
        {
            _status.Text = "Asking Windows Installer to remove AURION…";
            var code = await Msi.RunAsync($"/x {_productCode}{extra}", log, say, CancellationToken.None);

            _bar.Stop();

            if (Msi.Succeeded(code)) {
                // msiexec removes the components it owns, but it is purposely
                // conservative about files it did not install. This program is
                // running from a temporary copy (see Program.RelaunchFromTemp),
                // so it can now finish the choice the customer made without
                // deleting itself out from under its own process.
                _cleanupNote = _wiped ? RemoveEveryTrace() : KeepOnlyLicence();
                Farewell();
                return;
            }

            Failed(Msi.Explain(code), log);
        }
        catch (Exception ex)
        {
            _bar.Stop();
            Failed(ex.Message, log);
        }
    }

    /// <summary>
    /// Delete every remaining product file after Windows Installer has done
    /// its component-aware work. This is deliberately in the temporary
    /// uninstaller rather than an MSI action: by now msiexec has released its
    /// file handles and this executable is not inside the directory it removes.
    /// </summary>
    private string RemoveEveryTrace()
    {
        var root = SafeInstallRoot();
        if (root.Length == 0 || !Directory.Exists(root)) return "";
        try
        {
            Directory.Delete(root, recursive: true);
            return Directory.Exists(root)
                ? "Windows removed AURION, but the install folder still exists. Close anything using it and remove it manually."
                : "";
        }
        catch (Exception ex)
        {
            return "Windows removed AURION, but a remaining file could not be deleted: "
                + ex.Message + "\n\nClose File Explorer or antivirus scans using the install folder, then delete it manually.";
        }
    }

    /// <summary>
    /// Leave only data\\license. The requested "Keep licence" contract is
    /// intentionally narrower than the old "keep my trading data" wording:
    /// no settings, trading history, exports, strategies, runtimes or old
    /// executable files survive an uninstall. The next install discovers the
    /// licence in data\\license and starts with a clean profile.
    /// </summary>
    private string KeepOnlyLicence()
    {
        var root = SafeInstallRoot();
        if (root.Length == 0 || !Directory.Exists(root)) return "";
        try
        {
            var data = Path.Combine(root, "data");

            foreach (var entry in Directory.EnumerateFileSystemEntries(root))
            {
                if (string.Equals(Path.GetFullPath(entry), Path.GetFullPath(data),
                    StringComparison.OrdinalIgnoreCase)) continue;
                DeleteEntry(entry);
            }

            var licence = Path.Combine(data, "license");
            if (Directory.Exists(data))
            {
                foreach (var entry in Directory.EnumerateFileSystemEntries(data))
                {
                    if (string.Equals(Path.GetFullPath(entry), Path.GetFullPath(licence),
                        StringComparison.OrdinalIgnoreCase)) continue;
                    DeleteEntry(entry);
                }
            }

            // No licence is not a reason to retain an empty AURION tree. The
            // promise is *only* data\\license; if that item did not exist,
            // there is nothing to preserve and the empty data/root directories
            // are removed as well.
            if (!Directory.Exists(licence) && !File.Exists(licence))
            {
                if (Directory.Exists(data)) Directory.Delete(data, recursive: false);
                if (Directory.Exists(root)) Directory.Delete(root, recursive: false);
            }
            return "";
        }
        catch (Exception ex)
        {
            return "AURION itself was removed, but some non-licence files could not be deleted: "
                + ex.Message + "\n\nClose anything using the install folder and remove every item except data\\license.";
        }
    }

    private string SafeInstallRoot()
    {
        try
        {
            if (string.IsNullOrWhiteSpace(_installFolder)) return "";
            var root = Path.GetFullPath(_installFolder)
                .TrimEnd(Path.DirectorySeparatorChar, Path.AltDirectorySeparatorChar);
            // Never turn an absent or malformed folder argument into a request
            // to delete a drive root. A registered per-user installation always
            // has a non-root folder, so refusing this cannot lose a real one.
            var volume = Path.GetPathRoot(root) ?? "";
            return root.Length == 0 || string.Equals(root + Path.DirectorySeparatorChar, volume,
                StringComparison.OrdinalIgnoreCase) ? "" : root;
        }
        catch { return ""; }
    }

    private static void DeleteEntry(string entry)
    {
        if (Directory.Exists(entry)) Directory.Delete(entry, recursive: true);
        else if (File.Exists(entry)) File.Delete(entry);
    }

    /// <summary>
    /// The last thing AURION says.
    ///
    /// The window used to end by showing the two choices again - keep the
    /// data, or remove everything - over a title saying it had already
    /// been removed. The work was done and the question was dead, and
    /// leaving a destructive-looking button on screen after the fact
    /// reads as "did that not work?".
    ///
    /// It says goodbye instead, and tells the trader the one thing they
    /// might act on later: whether their data is still there.
    /// </summary>
    private void Farewell()
    {
        _done = true;
        _busy = false;

        _bar.Stop();
        _bar.Visible = false;
        _keep.Visible = _wipe.Visible = false;
        _remove.Visible = false;

        _title.Text = "Goodbye, and thank you";
        _lead.Text = _wiped
            ? "AURION and everything it held are gone from this computer. "
              + "No settings, no history, no licence - nothing left behind."
            : "AURION is gone. Only your activation licence remains, so a "
              + "new installation will unlock without asking for the key again.";

        _status.Text = _cleanupNote.Length > 0
            ? _cleanupNote
            : _wiped
                ? ""
                : _installFolder.Length > 0
                    ? "Only your licence remains in  " + _installFolder + "data\\license"
                    : "Only your licence remains.";

        _cancel.Text = "Close";
        _cancel.Primary = true;
        _cancel.Destructive = false;
        _cancel.Enabled = true;

        _lead.Fit(4);
        _status.Fit(_cleanupNote.Length > 0 ? 4 : 2);
        LayOutActions();
        Invalidate();
    }

    private void Failed(string why, string log)
    {
        _bar.Visible = false;
        _title.Text = "AURION could not be removed";
        _lead.Text = why.Length > 0 ? why : "Windows Installer did not say why.";
        _status.Text = "The full log is at " + log;

        _remove.Enabled = true;
        _remove.Text = "Try again";
        _cancel.Enabled = true;
        _cancel.Text = "Close";
        _keep.Enabled = _wipe.Enabled = true;
        _busy = false;

        _lead.Fit(3);
        _status.Fit(2);
        LayOutActions();
    }
}
