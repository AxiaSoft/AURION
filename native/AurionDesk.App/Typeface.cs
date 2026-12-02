using Microsoft.UI.Xaml;
using Microsoft.UI.Xaml.Controls;
using Microsoft.UI.Xaml.Media;

namespace Aurion.Desk.App;

/*
 * The product's three typefaces, in the window.
 *
 * The desk is set in Outfit, Persian and Arabic in Vazirmatn, and
 * every figure in IBM Plex Mono. That is not decoration: a price
 * column in a proportional face does not line up, and Segoe UI
 * draws Persian in a face no part of this product uses. A native
 * build in the system font is the single loudest way a port stops
 * looking like the thing it was ported from.
 *
 * The browser loads the .woff2 cut; DirectWrite cannot read that
 * format, so the .ttf cut of the same families is shipped beside
 * the executable and named here. A font file reference is
 * "path#family name" and the path is relative to the application,
 * which is how an unpackaged window finds a file it was published
 * with.
 *
 * Every name ends with a system face. A missing file must leave a
 * desk that is merely in the wrong font rather than a desk with no
 * text in it at all.
 */
public static class Typeface
{
    private const string Dir = "Assets/Fonts/";

    /// <summary>The interface face: Outfit, with Vazirmatn behind it.</summary>
    public static FontFamily Ui { get; } = new(
        Dir + "Outfit-Regular.ttf#Outfit, " + Dir + "Vazirmatn-Regular.ttf#Vazirmatn, Segoe UI");

    /// <summary>
    /// The same, in the weight the desk's headings are set in.
    ///
    /// Named rather than asked for with FontWeight: these are
    /// separate files, not a variable font, and asking a regular
    /// file for semibold gets a synthesised weight that is visibly
    /// not the one the stylesheet uses.
    /// </summary>
    public static FontFamily UiMedium { get; } = new(
        Dir + "Outfit-Medium.ttf#Outfit, " + Dir + "Vazirmatn-Medium.ttf#Vazirmatn, Segoe UI");

    public static FontFamily UiSemiBold { get; } = new(
        Dir + "Outfit-SemiBold.ttf#Outfit, " + Dir + "Vazirmatn-SemiBold.ttf#Vazirmatn, Segoe UI");

    /// <summary>
    /// Persian and Arabic, for a desk reading right to left.
    ///
    /// Outfit has no Arabic script at all, so on those two
    /// languages Vazirmatn leads and Outfit is behind it for the
    /// Latin a trading desk can never avoid - a symbol, a lot
    /// size, an order type.
    /// </summary>
    public static FontFamily Rtl { get; } = new(
        Dir + "Vazirmatn-Regular.ttf#Vazirmatn, " + Dir + "Outfit-Regular.ttf#Outfit, Segoe UI");

    /// <summary>Figures, in the face the web desk sets .mono in.</summary>
    public static FontFamily Mono { get; } = new(
        Dir + "IBMPlexMono-Regular.ttf#IBM Plex Mono, Consolas, Courier New");

    /// <summary>The text face for one language.</summary>
    public static FontFamily For(string lang) =>
        lang is "fa" or "ar" ? Rtl : Ui;

    /// <summary>
    /// Make that face the default for everything the window draws
    /// afterwards.
    ///
    /// An implicit style rather than a property set on the root:
    /// a Grid has no font of its own to inherit from, and setting
    /// one control at a time would mean every control this desk
    /// ever adds has to remember. Three target types cover the
    /// product - text, the templated controls, and the content
    /// inside them.
    /// </summary>
    /// <summary>
    /// Which way the desk is read.
    ///
    /// The web sets html[dir="rtl"] for Persian and Arabic and the
    /// whole stylesheet is written against it - every inset-inline,
    /// every margin-inline, the rail's edge, the accent bar on a nav
    /// item, the direction a risk bar grows in. The window set none
    /// of it, so a Persian desk was a left-to-right desk with
    /// Persian words in it: the rail on the wrong side, every label
    /// pinned to the wrong edge, every figure at the wrong end of
    /// its row. That is most of what "it is nothing like the web
    /// desk" has meant.
    /// </summary>
    public static FlowDirection Reading(string lang) =>
        lang is "fa" or "ar" ? FlowDirection.RightToLeft : FlowDirection.LeftToRight;

    public static void Apply(ResourceDictionary into, string lang)
    {
        var face = For(lang);

        /* The templated controls - buttons, fields, dropdowns - all
           read their face from this one theme resource, which is
           the only hook that reaches a control template from
           outside it. An implicit style on Control would not do
           it: WinUI matches an implicit style on the exact type,
           so a Style for Control is a Style nothing uses. */
        into["ContentControlThemeFontFamily"] = face;

        /* And plain text, which has no template to read it from. */
        Set<TextBlock>(into, TextBlock.FontFamilyProperty, face);
        Set<RichTextBlock>(into, RichTextBlock.FontFamilyProperty, face);
    }

    private static void Set<T>(ResourceDictionary into, DependencyProperty property, FontFamily face)
    {
        var style = new Style(typeof(T));
        style.Setters.Add(new Setter(property, face));
        /* Keyed by type, which is what makes it implicit: every
           instance built after this picks it up without naming it. */
        into[typeof(T)] = style;
    }
}
