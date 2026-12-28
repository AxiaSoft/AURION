/* ===========================================================================
   AURION — the chart workspace
   ===========================================================================
   The interface around the canvas: the top bar, the drawing rail, the right
   dock and everything that opens out of them.

   Why it is its own file. The old chart toolbar was twenty-eight equal
   buttons in a row across the top of the desk, growing by one every time a
   tool was added, with the zoom, the magnet and the bin mixed in among the
   drawing tools. It could not be organised further in place - the shape of
   it was the problem. This file replaces that shape.

   The rules it is built on:

     1. Every tool comes from ONE table. The rail, the flyouts, the
        shortcuts, the tooltips and the object names are all generated from
        it, so a new tool is one row here and nothing else.
     2. Nothing appears that does not work. A tool is only in the table if
        the engine can draw it; there are no placeholder buttons anywhere in
        this interface.
     3. The chart is the page. Panels are overlays or collapsible columns,
        never a frame the chart has to fit inside.
   =========================================================================== */
(function (global) {
  "use strict";

  /* ============================================================== icons == */
  /* One visual language: 24×24, 1.6 stroke, no fills, no emoji anywhere. */

  const I = {
    cursor: "M5 3l14 8-6 1.6L10.5 20z",
    cross: "M12 3v18M3 12h18",
    dot: "M12 10.6a1.4 1.4 0 100 2.8 1.4 1.4 0 000-2.8M12 3v4M12 17v4M3 12h4M17 12h4",
    eraser: "M4 16l7-7 5 5-4 4H6zM13 6l3-3 5 5-3 3",
    magnet: "M7 4v8a5 5 0 0010 0V4M7 4H4v8a8 8 0 0016 0V4h-3",
    pin: "M9 3h6l-1 6 4 4v2H6v-2l4-4-1-6M12 15v6",
    trend: "M4 18L20 6",
    ray: "M4 18L20 6M15 6h5v5",
    extended: "M2 20L22 4",
    hline: "M3 12h18",
    hray: "M8 12h13M8 9v6",
    vline: "M12 3v18",
    crossline: "M3 14h18M10 3v18",
    priceline: "M3 12h12M16 8h5v8h-5z",
    dateline: "M12 3v18M8 3h8",
    arrow: "M5 19L19 5M13 5h6v6",
    infoline: "M4 18L20 6M11 3h4v4h-4z",
    parallel: "M4 16L14 6M9 20L19 10",
    channel: "M4 16L14 6M9 20L19 10M6.5 18L16.5 8",
    flatchannel: "M4 8h16M4 16h16M4 8v8",
    disjoint: "M3 14L10 7M13 17L21 9",
    regression: "M4 19L20 7M5 15l4-2 4 1 5-4M4 20h16",
    pitchfork: "M4 20L12 4L20 20M12 4v16",
    schiff: "M6 20L12 8L18 20M12 8V4",
    modschiff: "M6 20L12 10L18 20M12 10L9 4",
    fib: "M4 6h16M4 10h16M4 14h11M4 18h16",
    fibext: "M4 5h16M4 10h16M4 15h9M4 20h16M20 15h-4",
    fibchannel: "M3 10L21 4M3 15L21 9M3 20L21 14",
    fibtime: "M6 4v16M10 4v16M16 4v16",
    fibcircle: "M12 12a9 9 0 100 .01M12 12a5 5 0 100 .01M12 12a2 2 0 100 .01",
    fibarc: "M3 20a9 9 0 0118 0M7 20a5 5 0 0110 0",
    fibspiral: "M13 12a2 2 0 10-2 2 4 4 0 004-4 7 7 0 10-7 7",
    fibwedge: "M4 20L20 4M4 20L20 12M4 20h16",
    gannfan: "M4 20L20 4M4 20L20 10M4 20L20 16M4 20L14 4",
    gannbox: "M4 5h16v14H4zM4 12h16M12 5v14",
    gannsquare: "M4 5h16v14H4zM4 5l16 14M20 5L4 19",
    rect: "M4 6h16v12H4z",
    rotrect: "M3 14l8-8 10 4-8 8z",
    circle: "M12 3a9 9 0 100 18 9 9 0 000-18",
    ellipse: "M12 6c5 0 9 2.7 9 6s-4 6-9 6-9-2.7-9-6 4-6 9-6",
    triangle: "M12 4L21 19H3z",
    polyline: "M3 17l5-6 4 3 4-7 5 4",
    polygon: "M12 3l8 6-3 10H7L4 9z",
    arc: "M4 18a8 8 0 0116 0",
    curve: "M3 18c5 0 5-12 10-12s5 12 8 12",
    doublecurve: "M3 15c3 0 3-7 6-7s3 7 6 7 3-7 6-7",
    path: "M3 18c6 0 6-10 12-10h5M17 5l3 3-3 3",
    xabcd: "M3 18l4-9 4 6 4-9 6 12",
    abcd: "M3 17l5-8 5 6 8-10",
    headshoulders: "M3 18l3-4 3 2 3-8 3 8 3-2 3 4",
    elliott5: "M3 19l3-5 2 3 4-8 2 4 6-9",
    elliott3: "M4 18l5-8 4 5 7-9",
    threedrives: "M3 18l3-4 2 3 3-6 2 4 3-6 4 4",
    measure: "M5 19L19 5M8 19H5v-3M19 8V5h-3",
    pricerange: "M4 8h16M4 16h16M12 8v8M9 11l3-3 3 3M9 13l3 3 3-3",
    daterange: "M8 4v16M16 4v16M8 12h8M10 9l-2 3 2 3M14 9l2 3-2 3",
    long: "M4 16h16M4 16V9M7 12l-3-3-3 3M4 20h16",
    short: "M4 8h16M4 8v7M7 12l-3 3-3-3M4 4h16",
    text: "M5 6h14M12 6v13",
    note: "M4 5h16v10H9l-5 4z",
    callout: "M8 4h12v9H14l-3 4v-4H8z M8 13L3 20",
    label: "M3 8h12l5 4-5 4H3z",
    pricelabel: "M3 8h11l6 4-6 4H3zM6 12h5",
    flag: "M6 21V4M6 4h11l-2.5 4L17 12H6",
    emoji: "M12 3a9 9 0 100 18 9 9 0 000-18M9 10v.01M15 10v.01M8.5 14c1.8 2 5.2 2 7 0",
    brush: "M4 17c4-6 8 2 12-4 2-3 4-4 4-4",
    // A pencil: the barrel, the collar where the wood starts, and the
    // mark it has just left. Used for the button that opens the drawing
    // tools, where "brush" read as a stray squiggle at 20px.
    pencil: "M4 20h4L19.5 8.5a2.1 2.1 0 0 0 -3 -3L5 17v3|M14.5 7l3 3",
    highlighter: "M5 18h5l9-9-4-4-9 9zM4 21h16",
    freearrow: "M3 17c5-8 9 2 14-8M14 5h4v4",
    zoomIn: "M11 5a6 6 0 100 12 6 6 0 000-12M20 20l-4.5-4.5M8 11h6M11 8v6",
    zoomOut: "M11 5a6 6 0 100 12 6 6 0 000-12M20 20l-4.5-4.5M8 11h6",
    fit: "M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5",
    auto: "M4 18V6M4 18h16M8 15l3-5 3 3 4-7",
    undo: "M9 14L4 9l5-5M4 9h10a6 6 0 110 12h-2",
    redo: "M15 14l5-5-5-5M20 9H10a6 6 0 100 12h2",
    layers: "M12 3l9 5-9 5-9-5zM3 13l9 5 9-5",
    settings: "M12 9a3 3 0 100 6 3 3 0 000-6M4.5 12l-1.3-.8.9-3.3 1.5.2.9-1.6-.7-1.4 2.4-2.4 1.4.7 1.6-.9-.2-1.5h3.4l.2 1.5 1.6.9 1.4-.7 2.4 2.4-.7 1.4.9 1.6 1.5.2v3.4l-1.5.2-.9 1.6.7 1.4-2.4 2.4-1.4-.7-1.6.9-.2 1.5h-3.4l-.2-1.5-1.6-.9-1.4.7-2.4-2.4.7-1.4-.9-1.6-1.5-.2z",
    indicators: "M3 17l4-6 4 4 3-8 3 6 4-3",
    full: "M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5",
    exit: "M9 4H4v5M15 4h5v5M9 20H4v-5M15 20h5v-5",
    close: "M6 6l12 12M18 6L6 18",
    eye: "M2 12s3.6-6 10-6 10 6 10 6-3.6 6-10 6-10-6-10-6M12 9.5a2.5 2.5 0 100 5 2.5 2.5 0 000-5",
    eyeOff: "M4 4l16 16M10 6.3A8 8 0 0112 6c6.4 0 10 6 10 6a17 17 0 01-3.2 3.7M6.4 8.6A17 17 0 002 12s3.6 6 10 6a9 9 0 003.3-.6",
    lock: "M5 11h14v9H5zM8 11V7a4 4 0 118 0v4",
    unlock: "M5 11h14v9H5zM8 11V7a4 4 0 017.7-1.5",
    trash: "M5 7h14M9 7V5h6v2M8 7l1 13h6l1-13",
    chart: "M4 19V5M4 19h16M8 16V9M12 16v-4M16 16V6",
    clock: "M12 3a9 9 0 100 18 9 9 0 000-18M12 7v5l3 2",
    grid: "M4 4h16v16H4zM4 10h16M4 15h16M10 4v16M15 4v16",
    plus: "M12 5v14M5 12h14",
    search: "M11 4a7 7 0 100 14 7 7 0 000-14M20 20l-4-4",
    chevron: "M9 6l6 6-6 6",
    toEnd: "M5 12h11M11 7l5 5-5 5M20 5v14",
    panel: "M4 5h16v14H4zM15 5v14",
    /* The positions dock: a pane across the bottom, not down one side. */
    posdock: "M4 5h16v14H4zM4 14h16",
    /* Candles, then empty room, then the price column. */
    headgap: "M3 10v5M6 7v11M9 11v4M12 8v9M20 4v16",
    tick: "M5 12.5l4.5 4.5L19 7",
    /* Replay. A play triangle, a pause, a single step either way, and
       a rewind to the start of the window. */
    play: "M8 5l11 7-11 7z",
    pause: "M9 5v14M15 5v14",
    stepFwd: "M5 5l9 7-9 7zM18 5v14",
    stepBack: "M19 5l-9 7 9 7zM6 5v14",
    rewind: "M6 5v14M20 5l-9 7 9 7z",
    /* The mirror of rewind: jump to the newest candle in the window.
       Asked for beside the one that goes back to the first. */
    forward: "M18 5v14M4 5l9 7-9 7z",
    /* A volume profile: horizontal bars growing from the left edge,
       longest in the middle where the point of control sits. Drawn as
       four rules rather than filled boxes so it reads at 20px. */
    vprofile: "M4 4v16|M5 6h6|M5 9.5h12|M5 13h9|M5 16.5h4|M19 9.5h2",
    /* Layouts. A workspace seen from above - the chart with its panel -
       rather than the bookmark ribbon other sites use, because a layout
       is not a saved page; it is a saved arrangement. */
    layout: "M4 5h16v14H4z|M14 5v14|M4 12h10",
    /* The order ticket: a form with a line to fill and a tear-off
       edge. The eye, the clock, the layers and the cog beside it in
       the strip are all borrowed from elsewhere in this set - this
       one had no glyph of its own. */
    ticket: "M4 6h16v12H4z|M8 10h8|M8 14h5|M16 6v12",
    /* The split: one frame, then the same frame divided. Drawn as
       the result rather than as an abstract grid, because the menu
       it sits in offers four of them and they differ only in where
       the division falls. */
    split: "M3 5h18v14H3z|M12 5v14",
    /* Putting the current arrangement away: a disk, drawn as the shape
       it is rather than as the floppy nobody under thirty has held. */
    save: "M5 5h11l3 3v11H5z|M8 5v5h7V5|M8 19v-5h8v5",
    /* The panel that holds what used to crowd the header: three
       sliders, which is what every chart site draws for "how this
       chart is set up". */
    sliders: "M4 7h10|M18 7h2|M4 12h4|M12 12h8|M4 17h12|M20 17h0",
    /* One cell filling the stage, and the way back out of it. */
    expand: "M4 10V4h6|M20 14v6h-6|M4 4l6 6|M20 20l-6-6",
    shrink: "M10 4v6H4|M14 20v-6h6|M10 10L4 4|M14 14l6 6",
    /* Renaming a saved layout: a pencil, smaller than the drawing
       one so it reads as an edit rather than as a tool. */
    rename: "M4 20h4L18.5 9.5l-4-4L4 16v4|M14 6l4 4",
  };

  function svg(path, cls) {
    const body = String(path || "").split("|").map((d) => '<path d="' + d + '"/>').join("");
    return '<svg aria-hidden="true" focusable="false" class="' + (cls || "") + '" viewBox="0 0 24 24" fill="none" stroke="currentColor" ' +
      'stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' + body + "</svg>";
  }

  /* =========================================================== the table == */
  /*
     Every drawing tool the engine can render, in the group it belongs to.
     `key` is the single-press shortcut. Groups collapse into one rail button
     that remembers the last tool used from it - which is what stops a
     toolkit this size from becoming a wall.
  */

  const GROUPS = [
    {
      id: "cursor", label: "Cursors", icon: "cursor",
      tools: [
        { id: "cursor", label: "Cross cursor", icon: "cursor", key: "1", desc: "Select, move and pan" },
        { id: "crosshair", label: "Crosshair", icon: "cross", key: "2", mode: "crosshair:cross" },
        { id: "dotcursor", label: "Dot cursor", icon: "dot", mode: "crosshair:dot" },
        { id: "eraser", label: "Eraser", icon: "eraser", key: "3", desc: "Click an object to remove it" },
      ],
    },
    {
      id: "lines", label: "Lines", icon: "trend",
      tools: [
        { id: "trend", label: "Trend line", icon: "trend", key: "t" },
        { id: "ray", label: "Ray", icon: "ray" },
        { id: "extended", label: "Extended line", icon: "extended" },
        { id: "hline", label: "Horizontal line", icon: "hline", key: "h" },
        { id: "hray", label: "Horizontal ray", icon: "hray" },
        { id: "vline", label: "Vertical line", icon: "vline", key: "v" },
        { id: "crossline", label: "Cross line", icon: "crossline" },
        { id: "priceline", label: "Price line", icon: "priceline" },
        { id: "dateline", label: "Date line", icon: "dateline" },
        { id: "arrow", label: "Arrow", icon: "arrow", key: "a" },
        { id: "infoline", label: "Info line", icon: "infoline" },
      ],
    },
    {
      id: "channels", label: "Channels", icon: "channel",
      tools: [
        { id: "parallel", label: "Parallel channel", icon: "parallel" },
        { id: "channel", label: "Filled channel", icon: "channel" },
        { id: "flatchannel", label: "Flat top / bottom", icon: "flatchannel" },
        { id: "disjoint", label: "Disjoint channel", icon: "disjoint" },
        { id: "regression", label: "Regression channel", icon: "regression" },
        { id: "pitchfork", label: "Andrew's pitchfork", icon: "pitchfork", key: "p" },
        { id: "schiff", label: "Schiff pitchfork", icon: "schiff" },
        { id: "modschiff", label: "Modified Schiff", icon: "modschiff" },
      ],
    },
    {
      id: "fib", label: "Fibonacci", icon: "fib",
      tools: [
        { id: "fib", label: "Fib retracement", icon: "fib", key: "f" },
        { id: "fibext", label: "Fib extension", icon: "fibext" },
        { id: "fibchannel", label: "Fib channel", icon: "fibchannel" },
        { id: "fibtime", label: "Fib time zones", icon: "fibtime" },
        { id: "fibcircle", label: "Fib circles", icon: "fibcircle" },
        { id: "fibarc", label: "Fib speed arcs", icon: "fibarc" },
        { id: "fibspiral", label: "Fib spiral", icon: "fibspiral" },
        { id: "fibwedge", label: "Fib wedge", icon: "fibwedge" },
      ],
    },
    {
      id: "gann", label: "Gann", icon: "gannfan",
      tools: [
        { id: "gannfan", label: "Gann fan", icon: "gannfan" },
        { id: "gannbox", label: "Gann box", icon: "gannbox" },
        { id: "gannsquare", label: "Gann square", icon: "gannsquare" },
      ],
    },
    {
      id: "shapes", label: "Shapes", icon: "rect",
      tools: [
        { id: "rect", label: "Rectangle", icon: "rect", key: "r" },
        { id: "rotrect", label: "Rotated rectangle", icon: "rotrect" },
        { id: "circle", label: "Circle", icon: "circle" },
        { id: "ellipse", label: "Ellipse", icon: "ellipse" },
        { id: "triangle", label: "Triangle", icon: "triangle" },
        { id: "polyline", label: "Polyline", icon: "polyline" },
        { id: "polygon", label: "Polygon", icon: "polygon" },
        { id: "arc", label: "Arc", icon: "arc" },
        { id: "curve", label: "Curve", icon: "curve" },
        { id: "doublecurve", label: "Double curve", icon: "doublecurve" },
        { id: "path", label: "Path", icon: "path" },
      ],
    },
    {
      id: "patterns", label: "Patterns", icon: "xabcd",
      tools: [
        { id: "xabcd", label: "XABCD pattern", icon: "xabcd" },
        { id: "abcd", label: "ABCD pattern", icon: "abcd" },
        { id: "headshoulders", label: "Head & shoulders", icon: "headshoulders" },
        { id: "elliott5", label: "Elliott impulse (1-5)", icon: "elliott5" },
        { id: "elliott3", label: "Elliott correction (A-C)", icon: "elliott3" },
        { id: "threedrives", label: "Three drives", icon: "threedrives" },
        { id: "gartley", label: "Gartley", icon: "xabcd", ratios: true },
        { id: "butterfly", label: "Butterfly", icon: "xabcd", ratios: true },
        { id: "bat", label: "Bat", icon: "xabcd", ratios: true },
        { id: "crab", label: "Crab", icon: "xabcd", ratios: true },
        { id: "cypher", label: "Cypher", icon: "xabcd", ratios: true },
      ],
    },
    {
      id: "measure", label: "Measure & position", icon: "measure",
      tools: [
        { id: "measure", label: "Date & price range", icon: "measure", key: "m" },
        { id: "pricerange", label: "Price range", icon: "pricerange" },
        { id: "daterange", label: "Date range", icon: "daterange" },
        { id: "long", label: "Long position", icon: "long", key: "l" },
        { id: "short", label: "Short position", icon: "short", key: "s" },
      ],
    },
    {
      id: "annotate", label: "Annotations", icon: "text",
      tools: [
        { id: "text", label: "Text", icon: "text" },
        { id: "note", label: "Note", icon: "note" },
        { id: "callout", label: "Callout", icon: "callout" },
        { id: "label", label: "Label", icon: "label" },
        { id: "pricelabel", label: "Price label", icon: "pricelabel" },
        { id: "flag", label: "Flag", icon: "flag" },
        { id: "emoji", label: "Marker", icon: "emoji" },
      ],
    },
    {
      /* The volume profile. One row, not five.
       *
       * It shipped as the full terminal set - fixed range, anchored,
       * visible range, session, periodic - and came back: "the way
       * they are drawn is wrong, when I make the chart bigger I see
       * several volume profiles on the screen; it should be drawn by
       * hand, resizable, and no more than one."
       *
       * Session and periodic drew one histogram per day or per week,
       * so zooming out multiplied them; visible-range re-anchored
       * itself to the viewport, so it could not be placed at all.
       * What is left is the one a trader actually draws: pick the
       * bars, get their profile, move it and resize it afterwards. */
      id: "volume", label: "Volume profile", icon: "vprofile",
      tools: [
        /* One tool in this family. The delta profile that used to
           sit beside it was asked for and then asked to be removed
           again; a saved one opens as this (see VP_LEGACY). */
        { id: "vprofile", label: "Volume profile", icon: "vprofile", key: "u",
          desc: "Drag across the bars to profile" },
      ],
    },
    {
      id: "brush", label: "Freehand", icon: "brush",
      tools: [
        { id: "brush", label: "Brush", icon: "brush", key: "b" },
        { id: "highlighter", label: "Highlighter", icon: "highlighter" },
        { id: "freearrow", label: "Freehand arrow", icon: "freearrow" },
      ],
    },
  ];

  const TOOL_BY_ID = {};
  GROUPS.forEach((g) => g.tools.forEach((t) => { TOOL_BY_ID[t.id] = Object.assign({ group: g.id }, t); }));

  /** Chart types the engine implements, in the order the menu shows them. */
  const CHART_TYPES = [
    { id: "candles", label: "Candles", icon: "chart" },
    { id: "hollow", label: "Hollow candles", icon: "chart" },
    { id: "bar", label: "Bars (OHLC)", icon: "chart" },
    { id: "line", label: "Line", icon: "trend" },
    { id: "area", label: "Area", icon: "trend" },
    { id: "baseline", label: "Baseline", icon: "trend" },
    { id: "heikin", label: "Heikin Ashi", icon: "chart" },
    { id: "renko", label: "Renko", icon: "grid" },
    { id: "linebreak", label: "Line break", icon: "grid" },
  ];

  /**
   * The timeframes the data source actually has.
   *
   * MetaTrader serves these nine and no others - there is no second, no
   * three-minute and no two-hour bar to ask for. Offering them would be a
   * control that cannot work, so they are not here.
   */
  const TIMEFRAMES = [
    { id: "M1", label: "1 minute", short: "1m", group: "minutes" },
    { id: "M5", label: "5 minutes", short: "5m", group: "minutes" },
    { id: "M15", label: "15 minutes", short: "15m", group: "minutes" },
    { id: "M30", label: "30 minutes", short: "30m", group: "minutes" },
    { id: "H1", label: "1 hour", short: "1h", group: "hours" },
    { id: "H4", label: "4 hours", short: "4h", group: "hours" },
    { id: "D1", label: "1 day", short: "1D", group: "days" },
    { id: "W1", label: "1 week", short: "1W", group: "days" },
    { id: "MN1", label: "1 month", short: "1M", group: "days" },
  ];

  const QUICK_TF = ["M5", "M15", "H1", "H4", "D1"];

  /* There is no period strip any more - no 1D, 1W, 1M, 6M.
     It was added when the only way to widen the window was the wheel,
     and it did two jobs at once: it set the span on screen AND it was
     the button that fetched more history. Asked for its removal
     directly: "I only want to move by dragging on the screen". Four
     buttons that each reset the view to a fixed span are the opposite
     of that - every drag into the past was one press away from being
     thrown back to the live edge.
     Dragging now owns both jobs. Reaching the oldest bar held asks the
     engine for an older window (maybeLoadMoreHistory), so the history
     arrives because the trader went looking for it, which is the only
     moment anybody actually wants it. */

  const INDICATOR_GROUPS = [
    { id: "ma", label: "Moving averages" },
    { id: "momentum", label: "Momentum & oscillators" },
    { id: "volatility", label: "Volatility" },
    { id: "volume", label: "Volume" },
    { id: "sessions", label: "Sessions" },
  ];

  /** Human names for indicators, kept here so the maths file stays pure. */
  const INDICATOR_TEXT = {
    sessions: ["Trading sessions",
      "Shades the Asian, London and New York hours behind price. Where two overlap the band is darker - that window is the busiest of the day."],
    sma: ["Simple moving average", "The mean close over N bars."],
    ema: ["Exponential moving average", "Weighted towards the most recent bars."],
    wma: ["Weighted moving average", "Linear weights, newest bar heaviest."],
    bb: ["Bollinger Bands", "A moving average with standard-deviation bands."],
    donchian: ["Donchian channel", "The highest high and lowest low of N bars."],
    vwap: ["Anchored VWAP", "Volume-weighted average price from the first visible bar."],
    volume: ["Volume", "Traded volume per bar, with its own average."],
    rsi: ["Relative strength index", "Wilder's RSI. Above 70 stretched, below 30 stretched the other way."],
    macd: ["MACD", "Two moving averages, their difference and its signal line."],
    stoch: ["Stochastic", "Where the close sits inside the recent range."],
    atr: ["Average true range", "How far price travels in a bar, on average."],
    /* The second shelf. Every one of these is on the public charting
       sites a trader will have come from, and their absence was the
       whole of "add the indicators it has that we do not". */
    hma: ["Hull moving average", "A fast average with far less lag than an EMA."],
    vwma: ["Volume-weighted moving average", "The mean close, weighted by where the volume was."],
    ichimoku: ["Ichimoku cloud", "Five lines: two averages, a cloud projected ahead and the close plotted behind."],
    psar: ["Parabolic SAR", "A trailing stop that accelerates while the trend makes new extremes."],
    supertrend: ["Supertrend", "An ATR band that only moves in the trend's favour, and flips when price closes through it."],
    keltner: ["Keltner channels", "An EMA with ATR bands - wider in a fast market, not in a noisy one."],
    adx: ["ADX and DMI", "How strong the trend is, and which side is driving it."],
    cci: ["Commodity channel index", "How far the typical price is from its own average."],
    williams: ["Williams %R", "Where the close sits in the range, read from the high down."],
    roc: ["Rate of change", "The move since N bars ago, as a percentage."],
    ao: ["Awesome oscillator", "The gap between a fast and a slow median average."],
    obv: ["On-balance volume", "A running total of volume, signed by the bar's direction."],
    mfi: ["Money flow index", "The RSI of money flow rather than of price."],
    cmf: ["Chaikin money flow", "Where in its range each bar closed, weighted by volume."],
  };

  /* =============================================================== state == */

  const LS_DOCK = "aurion.chart.dock";
  const LS_GROUP = "aurion.chart.lasttool";

  const ui = {
    chart: null,
    root: null,
    ctx: null,
    lastOfGroup: {},
    dockTab: "objects",
    dockOpen: true,
    menu: null,
    fullscreen: false,
    /* Where the trader dragged the floating style editor to, if they
       have. Session-lived on purpose - see placeStyleBar. */
    stylePos: null,
  };

  function esc(s) {
    return String(s === undefined || s === null ? "" : s)
      .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;"); // apostrophe too - see the note on esc() in app.js
  }

  /**
   * i18n with a fallback.
   *
   * Note what this does NOT read: global.I18N.
   *
   * i18n.js declares the desk's translator as `const I18N = {...}` at the
   * top level of a classic script. A top-level const is a global LEXICAL
   * binding - every other script can see the bare name `I18N`, but it is
   * never installed as a property of window. `global.I18N` was therefore
   * undefined on every desk in every browser, this helper returned its
   * English fallback every single time, and the whole chart workspace -
   * the rail, the four menus, the dock, the properties panel - stayed in
   * English no matter what language the trader had chosen. The ninety-odd
   * chart.* keys already sitting in the language packs had never once been
   * reached.
   *
   * The bare name is read first, with the window property kept as a second
   * chance for any host that does attach it.
   */
  function tt(key, fallback) {
    try {
      const i = (typeof I18N !== "undefined" && I18N && I18N.t) ? I18N : (global.I18N || null);
      if (!i || !i.t) return fallback;
      /* has() when the host offers it: t() no longer hands a missing key
         back, so comparing its answer with the key stopped detecting a
         miss - and this caller has a better fallback than a guess made
         out of the key's own words. The comparison stays for a host that
         predates has(). */
      if (i.has && !i.has(key)) return fallback;
      const v = i.t(key);
      return (!v || v === key) ? fallback : v;
    } catch (e) { return fallback; }
  }

  /**
   * A table row's name in the trader's language.
   *
   * The tables in this file stay in English on purpose: they are the
   * fallback as well as the source of truth, so a desk running a language
   * pack that has not caught up with a newly added tool shows that tool's
   * English name rather than a raw dotted key.
   *
   * The key is derived from the row's own id and nothing else, which keeps
   * the rule the whole file is built on - a new tool is one row in one
   * table - true, at the cost of one line per language file.
   *
   * This used to read "tool names are terms", and left the entire rail,
   * every flyout, every menu and every object name in English on a desk
   * the trader had set to Persian. Some of them genuinely are terms of
   * art; which ones is a decision for the translator, who can leave a row
   * in English by translating it to itself. It is not a decision this file
   * gets to make on their behalf.
   */
  function nameOf(kind, row) {
    if (!row) return "";
    return tt("chart." + kind + "." + row.id, row.label || row.id);
  }

  /**
   * An indicator's name and one-line description, translated.
   *
   * Returns the same [name, description] pair INDICATOR_TEXT holds, so
   * every caller keeps working unchanged.
   */
  function indicatorText(id) {
    const fb = INDICATOR_TEXT[id] || [id, ""];
    return [tt("chart.ind." + id, fb[0]), tt("chart.ind_d." + id, fb[1])];
  }

  /** Is the dock an overlay over the chart rather than a column beside it?
      Matches the 980px breakpoint in chart.css where the dock starts to
      float; keep the two in step. */
  function narrow() {
    try { return window.matchMedia("(max-width: 980px)").matches; }
    catch (e) { return false; }
  }

  function read(k, fb) {
    try { const v = localStorage.getItem(k); return v === null ? fb : v; } catch (e) { return fb; }
  }
  function write(k, v) {
    try { localStorage.setItem(k, v); } catch (e) { /* private mode */ }
  }

  function loadLastTools() {
    try { ui.lastOfGroup = JSON.parse(read(LS_GROUP, "{}")) || {}; } catch (e) { ui.lastOfGroup = {}; }
    /* A remembered tool that no longer exists is a dead button on the
       rail - it draws nothing and the group looks broken. It happens
       whenever a tool is withdrawn (the four automatic volume
       profiles were), so the remembered id is checked against the
       table rather than merely checked for being present. */
    GROUPS.forEach((g) => {
      const want = ui.lastOfGroup[g.id];
      if (!want || !g.tools.some((t) => t.id === want)) ui.lastOfGroup[g.id] = g.tools[0].id;
    });
  }

  /* ================================================================ html == */

  function railHtml() {
    const groups = GROUPS.map((g) => {
      const toolId = ui.lastOfGroup[g.id] || g.tools[0].id;
      const tool = TOOL_BY_ID[toolId] || g.tools[0];
      const many = g.tools.length > 1;
      return `<div class="tvr-group" data-group="${g.id}">
        <button type="button" class="tvr-btn" data-tool="${tool.id}"
                title="${esc(nameOf("tool", tool))}${tool.key ? " (" + tool.key.toUpperCase() + ")" : ""}"
                aria-label="${esc(nameOf("tool", tool))}">${svg(I[tool.icon])}<span class="tvr-name">${esc(nameOf("grp", g))}</span></button>
        ${many ? `<button type="button" class="tvr-more" data-flyout="${g.id}"
                aria-label="${esc(nameOf("grp", g))}" aria-haspopup="true" aria-expanded="false"></button>` : ""}
      </div>`;
    }).join("");

    return `<nav class="tv-rail" id="tv-rail" aria-label="${esc(tt("chart.tools", "Drawing tools"))}">
      <!-- A real element, not a ::before. The sheet is dismissed by
           dragging it, and a pseudo-element cannot take a pointer. -->
      <div class="tvr-grab" id="tv-rail-grab" role="presentation"></div>
      ${groups}
      <div class="tvr-sep"></div>
      <button type="button" class="tvr-btn" id="tv-magnet" title="${esc(tt("chart.magnet", "Magnet"))}"
              aria-pressed="false">${svg(I.magnet)}<span class="tvr-name">${esc(tt("chart.magnet", "Magnet"))}</span></button>
      <!-- Not pressed in the markup. The pin is off by default now - a
           tool lets go of the pointer after one shape - and markRailState()
           repaints this from the stored setting as soon as the rail is
           bound, which is the only place that can read it: this template
           lives in a different scope from toolLocked(). Hardcoding "true"
           here, as it used to, drew the pin as on while the behaviour was
           off. -->
      <button type="button" class="tvr-btn" id="tv-toollock" title="${esc(tt("chart.tool_lock", "Keep the tool armed"))}"
              aria-pressed="false">${svg(I.pin)}<span class="tvr-name">${esc(tt("chart.tool_lock", "Keep the tool armed"))}</span></button>
      <button type="button" class="tvr-btn" id="tv-lockall" title="${esc(tt("chart.lock_all", "Lock all drawings"))}"
              aria-pressed="false">${svg(I.lock)}<span class="tvr-name">${esc(tt("chart.lock_all", "Lock all drawings"))}</span></button>
      <button type="button" class="tvr-btn" id="tv-hideall" title="${esc(tt("chart.hide_all", "Hide all drawings"))}"
              aria-pressed="false">${svg(I.eye)}<span class="tvr-name">${esc(tt("chart.hide_all", "Hide all drawings"))}</span></button>
      <button type="button" class="tvr-btn danger" id="tv-clear" title="${esc(tt("chart.delete_all", "Remove all drawings"))}">${svg(I.trash)}<span class="tvr-name">${esc(tt("chart.delete_all", "Remove all drawings"))}</span></button>
    </nav>
    <div class="tv-flyout" id="tv-flyout" hidden></div>
    <div class="tv-toolscrim" id="tv-toolscrim" aria-hidden="true"></div>
    <button type="button" class="tv-toolsfab" id="tv-toolsfab"
            aria-label="${esc(tt("chart.tools", "Drawing tools"))}" aria-expanded="false">
      ${svg(I.pencil)}
    </button>`;
  }

  /* ---------------------------------------------------------------
     One chart, with its own header and its own footer.

     Reported: "the charts that come beside the main chart look
     different from the main one, I want them to look the same", and
     "the instrument and interval pickers in the header should come
     onto the main chart the way the other charts have them".

     So there is one shape and the main chart wears it too. #tv-chartbox
     is still never rebuilt - it is the canvas the tools, the drawings
     and the order ticket all point at - it is simply wrapped in the
     same cell chrome everything else on the stage uses.
     --------------------------------------------------------------- */

  /** The selects, the price, replay and maximise. The same for every cell. */
  function cellTopHtml(n, o) {
    o = o || {};
    const cur = o.symbol || "";
    const tfs = TIMEFRAMES.map((t) =>
      `<option value="${esc(t.id)}"${t.id === o.timeframe ? " selected" : ""}>${esc(t.short)}</option>`).join("");
    /* ---- the two pickers, which are the DESK's, not this page's ----
     *
     * Reported, and fair: "the drawers do not use the system the desk
     * already has - a brand new drawer was built and dropped on the
     * chart page, and it is broken." Both headers are now the desk's
     * own controls rather than a second implementation of them:
     *
     *   - the instrument is an empty mount which the desk fills with
     *     symbolPickerHtml() and wires with bindInstrumentPicker() -
     *     literally the markets picker, with its portalled popover,
     *     its search field and its keyboard handling;
     *   - the interval is a plain <select>, which the desk's
     *     enhanceSelects() turns into its standard .dd-btn/.dd-menu
     *     dropdown as soon as it is in the document.
     *
     * Neither drawer is drawn here any more, which is the point:
     * there is nothing left on this page that can drift away from
     * the rest of the desk.
     */
    /* ---- the interval sits NEXT TO the instrument ------------------
     *
     * And it stays there. The last round moved the spacer above it,
     * which pushed the interval across to the buttons - reported at
     * once: "the interval has moved into the middle of the header
     * and is separated from the instrument drawer, in the layouts
     * window and in the main header both." The two pickers are one
     * statement - this market, at this interval - so they are one
     * group at the start of the strip, and the gap is after them. */
    return `<header class="tv-cell-top" data-cell-top="${n}">
        <span class="tv-cell-sym" data-cell-sym="${n}" data-value="${esc(cur)}"
              data-pick-id="tv-cellsym-${n}"></span>
        <select class="ctrl tv-cell-tf" data-cell-tf="${n}" data-value="${esc(o.timeframe || "")}"
                aria-label="${esc(tt("markets.timeframe", "Timeframe"))}">${tfs}</select>
        <!-- No price and no percentage here.
             Asked for in those words: the numbers in each chart's
             header are to go. They were a quote board glued to the
             side of a chart that already draws the last price on its
             own axis, in the right place on the scale, and they were
             the two widest things in a strip that also has to hold an
             instrument, an interval and two buttons - which is what
             made the interval picker look squeezed and over-long at
             once. The tick stream is unchanged; it simply has one
             fewer place to print. -->
        <span class="tv-spacer"></span>
        <!-- Replay belongs to a chart, not to the workspace: with four
             of them on the stage there is no such thing as "the"
             replay. Each cell arms its own, and the transport appears
             in that cell's footer. -->
        <button type="button" class="tv-cell-btn" data-cell-replay="${n}"
                aria-pressed="false"
                title="${esc(tt("chart.replay", "Replay"))}"
                aria-label="${esc(tt("chart.replay", "Replay"))}">${svg(I.play)}</button>
        <button type="button" class="tv-cell-btn" data-cell-max="${n}"
                aria-pressed="false"
                title="${esc(tt("chart.cell_max", "Full screen this chart"))}"
                aria-label="${esc(tt("chart.cell_max", "Full screen this chart"))}">${svg(I.expand)}</button>
      </header>`;
  }

  /**
   * Zoom, auto-scale, fit, and the way back to the live candle.
   *
   * One builder for every pane. Reported: "fit, zoom in, zoom out,
   * auto scale and go to the last candle only exist on the chart I
   * entered from the EA list - the other charts do not have them,
   * not even in an arrangement." They did not: this cluster was
   * written inline into the main chart's box and nowhere else, so
   * three quarters of a four-chart desk had no way to zoom except
   * the wheel and no way home at all.
   *
   * Cell one keeps its original ids, because the keyboard shortcuts
   * and the existing handlers address it by them; every pane also
   * carries data-nav, which is what the delegated handler reads.
   */
  function cellNavHtml(n) {
    const id = (name) => (n === 1 ? ` id="tv-${name}"` : "");
    const key = (name, cmd, label, path, cls) =>
      `<button type="button" class="tv-round${cls ? " " + cls : ""}"${id(name)}
         data-nav="${cmd}" data-nav-cell="${n}"
         title="${esc(label)}" aria-label="${esc(label)}">${svg(path)}</button>`;
    return `<div class="tv-nav" data-cell-nav="${n}">
      ${key("zin", "zin", tt("draw.zoom_in", "Zoom in") + " (+)", I.zoomIn)}
      ${key("zout", "zout", tt("draw.zoom_out", "Zoom out") + " (\u2212)", I.zoomOut)}
      ${key("auto", "auto", tt("chart.auto_scale", "Auto scale"), I.auto)}
      ${key("fit", "fit", tt("draw.fit", "Reset view") + " (Home)", I.fit)}
      <!-- Back to the live edge. It only exists while there is
           somewhere to go back to, which syncNav decides per pane. -->
      <button type="button" class="tv-round tv-latest"${n === 1 ? ' id="tv-latest"' : ""}
              data-nav="latest" data-nav-cell="${n}" hidden
              title="${esc(tt("chart.to_latest", "Go to the latest candle"))}"
              aria-label="${esc(tt("chart.to_latest", "Go to the latest candle"))}">${svg(I.toEnd)}</button>
    </div>`;
  }

  /** The footer a cell's replay transport is drawn into. Empty until armed. */
  function cellFootHtml(n) {
    return `<footer class="tv-cell-foot" data-cell-foot="${n}" hidden></footer>`;
  }

  function topHtml(o) {
    /* ---------------------------------------------------------------
       The workspace bar, emptied.

       Reported: "everything that is in the header should be removed
       and go into the instrument headers; if they do not fit, put
       them in a panel so they are easy to reach - except opening and
       closing the side panel and the positions panel."

       So what is left here is the way out, the two panel switches,
       and ONE button that opens the rest as a panel. The instrument,
       the interval, the price and replay all moved onto the chart
       they belong to; how the chart is drawn - type, indicators,
       settings, layouts, undo, redo, the gap at the live edge - is
       behind the panel button, because none of it is touched while
       reading a chart and all of it was competing with the chart for
       the same strip of screen.
       --------------------------------------------------------------- */
    return `<header class="tv-top">
      <button type="button" class="tv-icon" id="tv-back" title="${esc(tt("common.back", "Back"))}"
              aria-label="${esc(tt("common.back", "Back"))}">${svg(I.chevron, "flip")}</button>
      <!-- With one chart on the stage there is no question which chart
           the instrument, the interval, the price and replay belong
           to, and a header strip inside a chart that fills the screen
           is a second bar under the first. So the main chart's own
           header MOVES here - the same element, with the same
           handlers, not a copy - and moves back into the chart the
           moment the stage holds more than one. -->
      <div class="tv-solo" id="tv-solo"></div>
      <span class="tv-spacer"></span>
      <!-- Where the chart-tool buttons go when there is one chart to
           talk about: a single chart on the stage, or one of several
           put full screen. Asked for in those words - the chart's
           settings menus should all come up into the header, the way
           they were before the page could hold four charts, and the
           move should be animated. They are MOVED out of the panel
           below and back again; the panel keeps its button and its
           place for every arrangement that has more than one chart
           to be ambiguous about. -->
      <div class="tv-kit-inline" id="tv-kit-inline"></div>
      <!-- The panel. One button, and everything that used to crowd
           this bar is inside it, still as the same menus. -->
      <button type="button" class="tv-btn tv-kit-btn" id="tv-kit" aria-haspopup="true" aria-expanded="false"
              aria-controls="tv-kit-pop"
              title="${esc(tt("chart.chart_tools", "Chart tools"))}">${svg(I.sliders)}<span class="tvb-label">${esc(tt("chart.chart_tools", "Chart tools"))}</span></button>
      <span class="tv-div"></span>
      <button type="button" class="tv-icon" id="tv-pos-toggle" title="${esc(tt("chart.positions_dock", "Open positions"))}"
              aria-pressed="false" aria-controls="tv-posdock">${svg(I.posdock)}<span class="tv-icon-n" id="tv-pos-toggle-n" hidden></span></button>
      <button type="button" class="tv-icon" id="tv-dock-toggle" title="${esc(tt("chart.panel", "Side panel"))}" aria-pressed="true">${svg(I.panel)}</button>
    </header>
    <!-- Out of the bar, so nothing in it can be pushed off the edge at
         a narrow width. It is a panel of the same buttons that were in
         the header, each one still opening its own menu. -->
    <div class="tv-kit" id="tv-kit-pop" hidden role="group"
         aria-label="${esc(tt("chart.chart_tools", "Chart tools"))}">
      <button type="button" class="tv-btn" data-menu="type" aria-haspopup="true">${svg(I.chart)}<span class="tvb-label" id="tv-type-label">Candles</span></button>
      <button type="button" class="tv-btn" data-menu="indicators" aria-haspopup="true">${svg(I.indicators)}<span class="tvb-label">${esc(tt("chart.indicators", "Indicators"))}</span></button>
      <button type="button" class="tv-btn" data-menu="settings" aria-haspopup="true">${svg(I.settings)}<span class="tvb-label">${esc(tt("chart.settings", "Settings"))}</span></button>
      <button type="button" class="tv-btn" data-menu="layout" aria-haspopup="true"
              title="${esc(tt("chart.layouts", "Layouts"))}">${svg(I.layout)}<span class="tvb-label" id="tv-layout-label">${esc(tt("chart.layouts", "Layouts"))}</span></button>
      <div class="tv-kit-row">
        <button type="button" class="tv-icon" id="tv-undo" title="${esc(tt("draw.undo", "Undo"))} (Ctrl+Z)" disabled>${svg(I.undo)}</button>
        <button type="button" class="tv-icon" id="tv-redo" title="${esc(tt("chart.redo", "Redo"))} (Ctrl+Shift+Z)" disabled>${svg(I.redo)}</button>
        <button type="button" class="tv-icon" id="tv-headgap"
                title="${esc(tt("chart.head_gap", "Room at the live edge"))}"
                aria-label="${esc(tt("chart.head_gap", "Room at the live edge"))}"
                aria-pressed="false">${svg(I.headgap)}</button>
      </div>
    </div>`;
  }

  function dockHtml(o) {
    /* Positions get a tab of their own because the floating panel on the
       chart cannot be relied on at phone widths: it is anchored to the
       same bottom-start corner as the drawing-tools button, which is
       drawn over it. The tab carries a count so a trader can see there
       is something open without opening the panel to find out. */
    /* The panel is a drawing workspace, and it opens on Objects.

       It used to carry a Positions tab as well, added back when the
       open book was hard to see on a phone. The book has its own dock
       across the bottom of the chart now, which resizes the chart
       instead of covering it, so the tab was a second copy of the same
       list - and a worse one, because at phone width the panel is an
       overlay 300px wide across a 390px screen, so reading positions
       in it meant hiding the chart they belong to.

       Keeping it also made the panel behave as though it were broken:
       bind() ends with showDock(ui.dockTab || "objects"), so the tab
       the markup had selected was switched to Objects a moment after
       the panel appeared. Tapping Positions and being shown the
       drawing tools is exactly what that looks like from outside. */
    const first = "objects";

    /* Rebuilt.

       It was four tab labels and a close button on one 28px-high line
       inside a 290px column - 250px below 1200px. "Positions" with its
       count, "Objects", "Properties" and "Trade" do not fit in that,
       so the row overflowed: the labels were shaved and the close
       button was pushed past the edge, which is how a panel ends up
       with no visible way to shut it. The tabs are a scroller now and
       the close has its own place in a titled header, so neither can
       crowd the other out at any width.

       It also only looked like a tab strip. role="tablist" and
       role="tab" were there, but nothing said which tab was current
       and nothing tied a tab to the panel it governed, so the whole
       control announced as four unlabelled buttons; the panes were
       plain divs. The selected state was a 2px bottom border sitting
       directly on the strip's own 1px divider, so on a dim screen the
       current tab was a slightly thicker line.

       And they were 28px tall with a 26px close - this is the panel
       you use while holding a phone. Everything here is at least 44px
       where the pointer is coarse. */
    /* Replay first, because it is the one tab that changes what the
       whole workspace IS - everything else edits a chart of now, and
       this one moves the chart to then. Activity next to it, because
       the two are the panel's "state of the world" half; Objects and
       Properties are the editing half. */
    /* No watchlist pane. Asked for directly: take the watchlist out of
       the side panel. Every instrument it listed is already reachable
       from the instrument picker in a chart's own header - which is a
       searchable list rather than whatever happens to be ticking -
       and the arrangement can hold four of them side by side, which
       is the watchlist's own job done properly. */
    const tabs = [
      ["activity", tt("chart.activity", "Activity"), "tvd-activity", "clock"],
      ["objects", tt("chart.objects", "Objects"), "tvd-objects", "layers"],
      ["props", tt("chart.properties", "Properties"), "tvd-props", "settings"],
    ];
    /* The Trade tab is the manual order ticket - volume, stop, target,
       buy and sell - so it is here whenever the desk was given one. */
    if (o.ticket) tabs.push(["trade", tt("chart.trade", "Trade"), "tvd-trade", "ticket"]);
    /* Replay is here but not shown.

       It is no longer a tab a trader picks: it is entered from the
       red button in the header, and while a replay is running it
       TAKES THE TRADE TAB'S PLACE in the strip. Asked for in those
       words - when we go into replay, the Trade section of the side
       panel becomes Replay and the replay can be controlled there.

       Trade is the right one to displace. During a replay the order
       ticket is the one pane in the panel that would lie: it places
       live orders at the live price, and the trader is looking at
       last March. Everything else - objects, properties, the
       activity log - is still true about the chart in front of them.

       The markup is emitted once and the strip is re-pointed by
       replaySession() rather than rebuilt, so entering replay cannot
       disturb the drawing state the other panes are holding. */
    /* No Replay tab. The transport lives in the footer of the chart
       it belongs to now - asked for in those words - and with four
       charts possible on one stage a single tab could not have said
       which of them it was driving. */

    /* Icons, not words.
     *
     * Asked for directly, and the strip had the problem that asks for
     * it: five labels across a 250px column do not fit, so the row
     * became a sideways scroller - and a tab strip you have to scroll
     * to discover is a tab strip whose last tab nobody finds. Five
     * icons fit at every width this panel is ever drawn at, so the
     * scroller is gone with them.
     *
     * The label does NOT go away; it stops being painted. It is the
     * button's accessible name, its tooltip, and it is still in the
     * DOM for anything that reads the strip - an icon-only control
     * with no name is a button announced as "button". */
    const tab = ([id, label, pane, ico]) => {
      const cur = id === first;
      const off = id === "replay";
      return `<button type="button" role="tab" id="tvd-tab-${id}" data-dock="${id}"
        aria-controls="${pane}" aria-selected="${cur}" tabindex="${cur ? 0 : -1}"
        title="${esc(label)}" aria-label="${esc(label)}"
        class="tvd-tab${cur ? " on" : ""}"${off ? " hidden" : ""}>${svg(I[ico] || I.panel, "tvd-tab-i")}<span class="tvd-tab-t">${esc(label)}</span></button>`;
    };
    /* A tabpanel that scrolls has to be focusable, or a keyboard user
       can reach the tabs and then not the content under them. */
    const pane = (name, id, cls, body) => `<div class="tvd-body${cls ? " " + cls : ""}" id="${id}"
      role="tabpanel" aria-labelledby="tvd-tab-${name}" tabindex="0"
      data-pane="${name}"${first === name ? "" : " hidden"}>${body || ""}</div>`;

    /* The heading is gone.
     *
     * "Side panel" named the furniture, not the contents: it is the
     * one string in this workspace that a trader could read a hundred
     * times and learn nothing from, and it cost a whole 30px row at
     * the top of a 290px column - above a tab strip that already says
     * which of five things is on screen. Asked for directly: take the
     * side panel's name off.
     *
     * The region keeps a name for assistive technology, as an
     * aria-label rather than a visible heading, because a landmark
     * with no name is announced as an anonymous "complementary" and
     * is then impossible to pick out of a list of regions.
     *
     * The close button moves into the tab strip's own row. It is the
     * reason the strip can no longer crowd it out: the strip scrolls
     * and the button does not, so there is no width at which it is
     * pushed past the edge - which is the fault the removed header
     * was introduced to fix in the first place.
     */
    return `<aside class="tv-dock" id="tv-dock" aria-label="${esc(tt("chart.panel", "Side panel"))}">
      <div class="tvd-bar">
        <div class="tvd-tabs" role="tablist" aria-label="${esc(tt("chart.panel_tabs", "Panel sections"))}">
          ${tabs.map(tab).join("")}
        </div>
        <button type="button" class="tvd-close" id="tv-dock-close" aria-label="${esc(tt("common.close", "Close"))}">${svg(I.close)}</button>
      </div>

      <!-- Activity: what the desk is doing to this chart, and where
           it got to.

           It used to be #tv-hint, a floating box pinned to the
           bottom-start corner of the canvas - two rows of sentence
           and a progress bar, laid over the candles. Reported
           directly: the analysis and download notices in the corner
           of the chart are in the way, put them in the side panel.
           They were in the way in the literal sense - the corner of
           a chart is where the oldest visible candles and the
           volume histogram are - and in a second sense too: a line
           that appears unbidden over price, pushes nothing aside
           and vanishes on a timer is read as an alert, when all it
           is reporting is a background job going normally.

           Here it has somewhere to be. The id is unchanged, so
           paintHistoryEdge in app.js keeps filling the same element;
           only where that element lives has moved. -->
      ${pane("activity", "tvd-activity", "", `<div class="tv-hint" id="tv-hint" hidden></div>
        <p class="tvd-empty" id="tvd-activity-idle">${esc(tt("chart.activity_idle", "Nothing running. Downloads and strategy analysis are reported here."))}</p>`)}
      ${pane("objects", "tvd-objects")}
      ${pane("props", "tvd-props")}
      <!-- The order ticket, and nothing else. It used to be preceded
           by <div class="chart-levels">, a position:absolute box of
           position chips 280px wide parked over the bottom-right
           corner of the chart - the last survivor of the chips the
           on-chart positions panel replaced. The panel answers the
           same question in the same place without covering price, so
           the chips were a second, worse answer that floated over the
           candles and only existed when the desk had been opened on a
           ticket. -->
      ${o.ticket ? pane("trade", "tvd-trade", "", `${o.ticket}`) : ""}
    </aside>`;
  }

  function html(o) {
    o = o || {};
    loadLastTools();
    // The dock is a column beside the chart on a desktop and an overlay
    // on top of it on a phone, so "open" does not mean the same thing in
    // both places. Defaulting it open put an 82vw panel over the chart
    // the moment the page was opened on mobile - the chart was behind
    // its own sidebar before the trader had done anything. Remember the
    // trader's own choice either way; only the default differs.
    /* Where the dock is a column it may remember being open. Where it is an
       overlay it may not.

       The stored preference is one value shared by every width, so a trader
       who opened the dock at a desk arrived on a phone to find a 300px
       panel - most of a phone screen - sitting on top of the chart from the
       first frame. That reads as "half the chart is missing", and the cure
       was to tap the dock button, which is a poor thing to have to discover.
       On a narrow screen the chart opens as a chart; the dock is one tap
       away and its stored state is honoured again the moment there is room
       for it to be a column. */
    ui.dockOpen = narrow() ? false : read(LS_DOCK, "1") === "1";
    return `<div class="tv${ui.dockOpen ? "" : " no-dock"}" id="tv">
      ${topHtml(o)}
      <div class="tv-body">
        ${railHtml()}
        <div class="tv-scrim" id="tv-scrim" aria-hidden="true"></div>
        <!-- The stage, which may hold more than one chart.
             #tv-chartbox is always the first cell and is always the
             full workspace - the tools, the drawings and the order
             ticket all point at it. The companion cells are added by
             the desk when a split is chosen; see tv-grid in
             chart.css and paintChartSplit in app.js. -->
        <div class="tv-stage" id="tv-stage" data-split="1">
         <div class="tv-cell tv-cell-main" data-cell="1">
          ${cellTopHtml(1, o)}
          <div class="chart-box" id="tv-chartbox">
            <canvas id="cv-desk"></canvas>
            <div class="tv-style" id="tv-style" hidden></div>
            ${cellNavHtml(1)}
          </div>
          ${cellFootHtml(1)}
         </div>
        </div>
        <!-- Open positions, under the chart and only under the chart.

             A grid row rather than something floating over the chart:
             opening it takes height from the chart, the canvas is
             resized and the candles are redrawn, so nothing a trader
             is watching ends up behind their own position list.

             It is a row of .tv-body, not of .tv, and that is what
             keeps it out of the side panel's way. As a row of .tv it
             spanned the whole desk, so the panel beside the chart was
             cut short by the dock's height and the bottom quarter of
             it sat behind a list it has nothing to do with. Here it
             occupies the chart's column only, the panel spans both
             rows, and the two no longer share any space.

             It also means .tv-body keeps its height when the dock
             opens, which is what makes the mobile tools sheet - which
             hangs off the bottom of .tv-body - independent of this by
             construction rather than by cancelling a movement out. -->
      <section class="tv-posdock" id="tv-posdock" aria-label="${esc(tt("chart.positions", "Positions"))}">
        <!-- The height of this panel is the trader's to set.
             Asked for: "add a way to set the height of the positions
             panel on the chart page." It is a separator rather than a
             decoration, so it carries the role and the two values a
             separator has, and the arrow keys move it as well as the
             pointer - a drag is not an input everyone has. -->
        <div class="tv-posgrip" id="tv-posgrip" role="separator" tabindex="0"
             aria-orientation="horizontal"
             aria-label="${esc(tt("chart.pos_height", "Positions panel height"))}"></div>
        <header class="tv-posdock-head">
          <h3>${esc(tt("chart.positions", "Positions"))}</h3>
          <span class="tv-posdock-n" id="tv-posdock-n"></span>
          <span class="tv-spacer"></span>
          <span class="tv-posdock-sum mono" id="tv-posdock-sum"></span>
          <!-- Flatten the book from the panel that shows it.

               Disabled until there is something to close, so the
               control states the position of the account rather than
               offering an action that would do nothing. It is wired
               in app.js, with the same confirmation and the same
               endpoint as the header's emergency button. -->
          <button type="button" class="tv-btn tv-flatten" id="tv-posdock-flat" disabled
                  title="${esc(tt("exec.close_all", "Close all"))}">${esc(tt("exec.close_all", "Close all"))}</button>
          <button type="button" class="tv-icon" id="tv-posdock-close"
                  title="${esc(tt("chart.close", "Close"))}"
                  aria-label="${esc(tt("chart.close", "Close"))}">${svg(I.close)}</button>
        </header>
        <div class="tv-posdock-body" id="tv-posdock-body"></div>
      </section>
        ${dockHtml(o)}
      </div>
      <footer class="tv-status">
        <span id="tv-status-tool">${esc(tt("chart.mode_navigate", "Navigate"))}</span>
        <span class="tv-div"></span>
        <span id="tv-status-hint" class="sub">${esc(tt("chart.hint_nav", "Scroll to zoom · drag to pan · ctrl + right-drag stretches the candles"))}</span>
        <span class="tv-spacer"></span>
        <span class="mono" id="tick-lbl"></span>
        <span class="tv-div"></span>
        <!-- The clock, in UTC, because a session opens at a UTC hour
             and no two traders reading this desk are in the same
             place. The broker's server time is a third thing again,
             so the zone is written out rather than implied. -->
        <span class="tv-clock mono" id="tv-clock" title="${esc(tt("chart.clock_utc", "Market clock, UTC"))}"></span>
      </footer>
    </div>`;
  }

  global.AurionChartUI = {
    GROUPS, TOOL_BY_ID, CHART_TYPES, TIMEFRAMES, INDICATOR_GROUPS, INDICATOR_TEXT, ICONS: I,
    html, svg, esc, tt, nameOf, indicatorText, state: ui,
    /* The second half of this file builds companion cells, and a cell
       is a cell: the same header and the same footer as the main
       chart, from the same two builders, so the trader cannot find a
       difference between the chart they opened and the ones beside
       it. */
    cellTopHtml, cellFootHtml, cellNavHtml,
  };
})(typeof window !== "undefined" ? window : this);


/* ===========================================================================
   The controller
   ===========================================================================
   Everything above is description; this is behaviour. It binds one mounted
   workspace to one chart engine and owns: the rail and its flyouts, the four
   top menus, the dock with the object manager and the properties panel, the
   navigation buttons, the keyboard map and fullscreen.

   It holds no copy of the chart's state. Every panel is rendered from the
   engine on demand and re-rendered when the engine says something changed,
   so the two can never drift apart - which is the failure mode of every
   hand-synchronised toolbar.
   =========================================================================== */
(function (global) {
  "use strict";

  const UI = global.AurionChartUI;
  if (!UI) return;

  const { GROUPS, TOOL_BY_ID, CHART_TYPES, TIMEFRAMES, INDICATOR_GROUPS, INDICATOR_TEXT, ICONS: I } = UI;
  const svg = UI.svg, esc = UI.esc, tt = UI.tt, ui = UI.state;
  const nameOf = UI.nameOf, indicatorText = UI.indicatorText;

  const LS_POS = "aurion.chart.posdock";
  const LS_POSH = "aurion.chart.posdock.h";
  /* ---- the dock's height, which the trader sets -------------------
   *
   * Asked for again, and the reasoning that removed it was only ever
   * half right: one fixed size is tidy until the book has nine
   * positions in it, and then the panel that exists to show the book
   * shows three rows of it.
   *
   * --tv-posdock in chart.css is still the only number the grid row,
   * the chart's height and the tools sheet's offset are written in
   * terms of. The drag does not introduce a second one - it writes
   * that same custom property on .tv, which is where the default came
   * from, so everything that followed the default follows the drag. */
  const POS_MIN = 120;
  const posMax = () => Math.max(POS_MIN, Math.round(window.innerHeight * 0.7));

  function posHeightSet(px, save) {
    const tv = $("tv");
    if (!tv) return;
    const h = Math.max(POS_MIN, Math.min(posMax(), Math.round(px)));
    tv.style.setProperty("--tv-posdock", h + "px");
    const grip = $("tv-posgrip");
    if (grip) {
      grip.setAttribute("aria-valuenow", String(h));
      grip.setAttribute("aria-valuemin", String(POS_MIN));
      grip.setAttribute("aria-valuemax", String(posMax()));
    }
    if (save !== false) write(LS_POSH, String(h));
    redrawSoon();
  }

  function posHeightRead() {
    const n = Number(read(LS_POSH, ""));
    return Number.isFinite(n) && n >= POS_MIN ? n : 0;
  }

  /** The grip: pointer drag, and the arrow keys for everyone else. */
  function bindPosGrip() {
    const grip = $("tv-posgrip");
    const dock = $("tv-posdock");
    if (!grip || !dock || grip.dataset.bound === "1") return;
    grip.dataset.bound = "1";
    const held = posHeightRead();
    if (held) posHeightSet(held, false);
    else posHeightSet(dock.getBoundingClientRect().height || 176, false);
    let from = 0, at = 0;
    const move = (e) => {
      /* Upwards is taller: the panel grows from its own top edge. */
      posHeightSet(from + (at - e.clientY), false);
    };
    const up = (e) => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      document.body.classList.remove("tv-rowdrag");
      posHeightSet(from + (at - e.clientY));
    };
    grip.addEventListener("pointerdown", (e) => {
      if (e.button) return;
      e.preventDefault();
      from = dock.getBoundingClientRect().height;
      at = e.clientY;
      document.body.classList.add("tv-rowdrag");
      window.addEventListener("pointermove", move);
      window.addEventListener("pointerup", up);
    });
    grip.addEventListener("keydown", (e) => {
      const step = e.shiftKey ? 48 : 12;
      const now = dock.getBoundingClientRect().height;
      if (e.key === "ArrowUp") { e.preventDefault(); posHeightSet(now + step); }
      else if (e.key === "ArrowDown") { e.preventDefault(); posHeightSet(now - step); }
      else if (e.key === "Home") { e.preventDefault(); posHeightSet(POS_MIN); }
      else if (e.key === "End") { e.preventDefault(); posHeightSet(posMax()); }
    });
  }

  /** Is this a phone-sized screen?

      The describer above has its own narrow(), at the 980px the side
      panel floats at; this file is two IIFEs and that one is not in
      scope here. The positions dock folds into cards at 760, so that
      is the width that decides whether it opens by default. */
  function posNarrow() {
    try { return window.matchMedia("(max-width: 760px)").matches; }
    catch (e) { return false; }
  }
  const LS_DOCK = "aurion.chart.dock";
  const LS_GROUP = "aurion.chart.lasttool";
  const LS_TOOLLOCK = "aurion.chart.toollock";

  function $(id) { return document.getElementById(id); }
  function write(k, v) { try { localStorage.setItem(k, v); } catch (e) { /* */ } }
  function read(k, fb) { try { const v = localStorage.getItem(k); return v === null ? fb : v; } catch (e) { return fb; } }

  /**
   * Does a drawing tool stay armed after a shape is finished?
   *
   * No, by default. Reported directly: after using a tool once the
   * pointer has to come back to normal.
   *
   * The argument for arming it is real and still true - someone marking
   * up a session draws twenty lines and does not want to re-click the
   * tool twenty times. The argument against it is that it changes what
   * the next click does, on a chart where clicks move stops and targets
   * and the next click is usually not another drawing. A trader who
   * finishes a line and reaches for a level instead draws a second line
   * on top of it, and that surprise costs more than a re-click.
   *
   * So the behaviour is kept and the default is reversed: one shape,
   * back to the cursor. The switch is on the rail beside the magnet and
   * is remembered, so the twenty-line case is one click away and then
   * stays that way for good.
   */
  /* Tools that stay armed whatever the pin says. See onToolDone.
     The eraser is one of them and was reported as the clearest case:
     "the eraser switches itself off every time I rub something out".
     Rubbing out is never one shape - a trader clearing a chart does
     it four or five times in a row, and disarming between each meant
     re-arming between each. */
  const STICKY_TOOLS = ["brush", "highlighter", "eraser"];

  /* And the pin now starts ON.
   *
   * It was flipped off once, for a good reason at the time: finishing
   * a line and reaching for a stop drew a second line. Reported since,
   * plainly: "the drawing tools must not cut out until I have
   * finished." Both complaints are real and they point in opposite
   * directions, so the later one wins and the pin - which is on the
   * rail, is remembered, and says in words which way it is pointing -
   * is how the other is answered. Escape still disarms. */
  function toolLocked() { return read(LS_TOOLLOCK, "1") === "1"; }

  function setToolLock(on) {
    write(LS_TOOLLOCK, on ? "1" : "0");
    markRailState();
  }

  /* ============================================================== menus == */

  function closeMenu() {
    const m = $("tv-menu");
    if (m) m.remove();
    document.querySelectorAll('.tv-btn[aria-haspopup]').forEach((b) => b.setAttribute("aria-expanded", "false"));
    ui.menu = null;
  }

  /**
   * Re-render a menu without losing the trader's place in it.
   *
   * Returns a function to call after the innerHTML has been
   * replaced. Reported: changing one thing in the chart-tool menus
   * threw the list back to the top, so the second change had to be
   * hunted for again.
   */
  function keepPlace(el) {
    if (!el) return () => {};
    const tops = [...el.querySelectorAll("*")].filter((n) => n.scrollTop > 0)
      .map((n) => [n.className, n.scrollTop]);
    const own = el.scrollTop;
    return () => {
      el.scrollTop = own;
      tops.forEach(([cls, top]) => {
        const again = el.querySelector("." + String(cls).trim().split(/\s+/).join("."));
        if (again) again.scrollTop = top;
      });
    };
  }

  function openMenu(anchor, name, body, cls) {
    closeMenu();
    /* One thing open at a time, across the whole desk. The headers
       hold the desk's own pickers and dropdowns, and those are not
       ours to close - the desk is asked to. */
    if (ui.ctx && typeof ui.ctx.closeDrawers === "function") {
      try { ui.ctx.closeDrawers(); } catch (e) { /* a menu still opens */ }
    }
    const el = document.createElement("div");
    el.className = "tv-menu " + (cls || "");
    el.id = "tv-menu";
    el.setAttribute("role", "dialog");
    el.innerHTML = body;
    // Inside an element-level fullscreen only that element's subtree is
    // painted, so a menu parented to <body> would not be on screen at all.
    const fs = document.fullscreenElement;
    ((fs && fs !== document.documentElement && fs !== document.body) ? fs : document.body).appendChild(el);
    const r = anchor.getBoundingClientRect();
    const w = el.offsetWidth;
    let left = r.left;
    if (left + w > window.innerWidth - 8) left = Math.max(8, window.innerWidth - w - 8);
    el.style.left = left + "px";
    el.style.top = (r.bottom + 6) + "px";
    // A menu taller than the room under its button is pinned to the viewport
    // instead of running off the bottom of a laptop screen.
    const h = el.offsetHeight;
    if (r.bottom + 6 + h > window.innerHeight - 8) {
      el.style.top = Math.max(8, window.innerHeight - h - 8) + "px";
    }
    anchor.setAttribute("aria-expanded", "true");
    ui.menu = name;
    requestAnimationFrame(() => el.classList.add("in"));
    return el;
  }

  /* menuTimeframes, menuSymbols, pickerHtml, pickSymbolsHtml and
     pickTimeframesHtml are all gone. They were a second drawer
     implementation living on this page only, and that is exactly
     what was wrong with them: the chart headers now mount the
     desk's own instrument picker and the desk's own <select>
     dropdown, so there is one drawer system on the desk again. */

  function menuTypes() {
    const sel = targetChart() || ui.chart;
    return CHART_TYPES.map((t) => `<button type="button" class="tvm-row${t.id === sel.type ? " on" : ""}" data-pick-type="${t.id}">
      ${svg(I[t.icon], "tvm-ico")}<span>${esc(nameOf("type", t))}</span>
      ${t.id === (sel || ui.chart).type ? svg(I.tick, "tvm-tick") : ""}</button>`).join("");
  }

  function menuIndicators(query) {
    const lib = global.AurionSeries;
    if (!lib) return "";
    const q = String(query || "").trim().toLowerCase();
    const active = ((targetChart() || ui.chart).indicators || []).map((ind) => {
      const def = lib.INDICATOR_BY_ID[ind.type] || {};
      const text = indicatorText(ind.type);
      /* The field follows the value, not the other way round.
         Parabolic SAR's acceleration is 0.02 and its ceiling 0.2;
         with min=1 step=1 hardcoded, the only two numbers that
         indicator HAS were both rejected by its own input - the
         browser marked them invalid and every edit snapped to 1. */
      const params = Object.keys(ind.params || {}).map((k) => {
        const v = Number(ind.params[k]);
        const fractional = Number.isFinite(v) && !Number.isInteger(v);
        /* An indicator may declare the range a parameter is legal in,
           and the session bands are why. Every other parameter here
           is a bar count whose floor is 1, so the floor was hardcoded
           - and an hour's floor is 0. With min="1" the field refused
           midnight, which is both a real session boundary and the
           default for one of them. */
        const bound = (def.bounds || {})[k];
        const lo = bound ? bound[0] : (fractional ? 0.001 : 1);
        const hi = bound ? bound[1] : null;
        return `<label class="tvi-param"><span>${esc(tt("chart.ind_p." + k, k))}</span>
          <input type="number" data-ind-param="${ind.id}" data-key="${esc(k)}" value="${esc(ind.params[k])}"
            min="${lo}"${hi === null ? "" : ` max="${hi}"`} step="${fractional ? "0.01" : "1"}" /></label>`;
      }).join("");
      return `<div class="tvi-active" data-ind="${ind.id}">
        <div class="tvi-head">
          <b>${esc(text[0])}</b>
          <button type="button" class="tv-icon tiny" data-ind-vis="${ind.id}" aria-pressed="${ind.visible !== false}"
            title="${esc(tt("chart.visibility", "Show / hide"))}">${svg(ind.visible === false ? I.eyeOff : I.eye)}</button>
          <button type="button" class="tv-icon tiny danger" data-ind-del="${ind.id}"
            title="${esc(tt("common.delete", "Remove"))}">${svg(I.trash)}</button>
        </div>
        ${params ? `<div class="tvi-params">${params}</div>` : ""}
      </div>`;
    }).join("");

    const groups = INDICATOR_GROUPS.map((g) => {
      const rows = lib.INDICATORS.filter((d) => d.group === g.id).filter((d) => {
        if (!q) return true;
        /* Search the English AND the translated name. A trader who knows
           the indicator as "RSI" must still find it on a Persian desk, and
           one reading the Persian list must be able to type what they see. */
        const en = INDICATOR_TEXT[d.id] || [d.id, ""];
        const text = indicatorText(d.id);
        return (d.id + " " + en[0] + " " + en[1] + " " + text[0] + " " + text[1])
          .toLowerCase().indexOf(q) >= 0;
      }).map((d) => {
        const text = indicatorText(d.id);
        return `<button type="button" class="tvm-row wide" data-add-ind="${d.id}">
          <span class="tvm-ico mono">${esc(d.short)}</span>
          <span class="tvm-text"><b>${esc(text[0])}</b><small>${esc(text[1])}</small></span>
          ${svg(I.plus, "tvm-tick")}</button>`;
      }).join("");
      return rows ? `<div class="tvm-sec">${esc(nameOf("indgrp", g))}</div>${rows}` : "";
    }).join("");

    return `<div class="tvm-search dsk-search sm">${svg(I.search)}
        <input class="dsk-search-i" type="search" id="tv-ind-q" value="${esc(query || "")}" placeholder="${esc(tt("chart.search_ind", "Search indicators"))}" />
      </div>
      ${active ? `<div class="tvm-sec">${esc(tt("chart.on_chart", "On this chart"))}</div>${active}` : ""}
      ${groups || `<p class="tvm-note">${esc(tt("chart.no_ind", "Nothing matches that."))}</p>`}`;
  }

  function toggleRow(id, label, on, hint) {
    return `<button type="button" class="tvm-row" data-toggle="${id}" aria-pressed="${on}">
      <span class="tvm-text"><b>${esc(label)}</b>${hint ? `<small>${esc(hint)}</small>` : ""}</span>
      <span class="tv-switch${on ? " on" : ""}"><i></i></span></button>`;
  }

  function menuSettings() {
    /* Read from the pane the trader selected, so the switches show
       what that chart is doing rather than what cell one is. */
    const c = targetChart() || ui.chart;
    return `<div class="tvm-sec">${esc(tt("chart.appearance", "Appearance"))}</div>
      ${toggleRow("grid", tt("chart.grid", "Grid"), c.grid)}
      <div class="tvm-sec">${esc(tt("chart.crosshair", "Crosshair"))}</div>
      <div class="tvm-choice">
        ${["cross", "dot", "none"].map((m) => `<button type="button" data-cross="${m}" class="${c.crosshair === m ? "on" : ""}">${esc(tt("chart.cross_" + m, m))}</button>`).join("")}
      </div>
      <div class="tvm-sec">${esc(tt("chart.scales", "Price scale"))}</div>
      ${toggleRow("auto", tt("chart.auto_scale", "Auto scale"), c.scale.auto)}
      ${toggleRow("log", tt("chart.log_scale", "Logarithmic"), c.scale.log)}
      ${toggleRow("percent", tt("chart.percent_scale", "Percent"), c.scale.percent, tt("chart.percent_hint", "Axis labels relative to the first visible bar"))}
      ${toggleRow("invert", tt("chart.invert_scale", "Invert"), c.scale.invert)}
      <div class="tvm-sec">${esc(tt("chart.drawing", "Drawing"))}</div>
      <div class="tvm-choice">
        ${["off", "weak", "strong"].map((m) => `<button type="button" data-magnet="${m}" class="${c.magnet === m ? "on" : ""}">${esc(tt("chart.magnet_" + m, m))}</button>`).join("")}
      </div>
      ${toggleRow("snaptime", tt("chart.snap_time", "Snap to bar"), c.snapTime, tt("chart.snap_hint", "Anchors land on a bar, never between two"))}
      <div class="tvm-sec">${esc(tt("chart.trading", "Trading"))}</div>
      ${toggleRow("signals", tt("chart.signals", "Strategy signals"), c.showSignals)}`;
  }

  /* ============================================================ layouts == */

  const LS_LAYOUTS = "aurion.chart.layouts";
  const LS_SPLIT = "aurion.chart.split";
  /* What each pane was showing, kept between visits.
     Reported: "the instruments in the arrangement sometimes switch
     themselves to the fifteen-minute interval when I leave the chart
     page and come back." They did - leaving the page destroys the
     stage, and the cells were rebuilt from scratch on the desk's own
     interval every time, so whatever the trader had set them to was
     thrown away at the door. */
  const LS_CELLS = "aurion.chart.cells";

  function cellsRead() {
    try {
      const o = JSON.parse(localStorage.getItem(LS_CELLS) || "{}");
      return (o && typeof o === "object") ? o : {};
    } catch (e) { return {}; }
  }

  function cellsSave() {
    const out = cellsRead();
    document.querySelectorAll("[data-cell-sym]").forEach((el) => {
      const n = el.getAttribute("data-cell-sym");
      const tf = document.querySelector(`[data-cell-tf="${n}"]`);
      if (!el.dataset.value) return;
      out[n] = { symbol: el.dataset.value, timeframe: (tf && tf.dataset.value) || "" };
    });
    try { localStorage.setItem(LS_CELLS, JSON.stringify(out)); } catch (e) { /* private mode */ }
    return out;
  }
  ui.cellsSave = cellsSave;

  /* The split layouts, as the desk can actually draw them.
   *
   * Four and no more. A six- or eight-chart grid is a cell 200px tall
   * on a laptop, which is not a chart - it is a sparkline with axes,
   * and offering it would be offering something unusable to make a
   * menu look generous. */
  const SPLITS = [
    { id: "1", cells: 1, cols: 1, rows: 1, label: "Single chart" },
    { id: "2v", cells: 2, cols: 2, rows: 1, label: "Two, side by side" },
    { id: "2h", cells: 2, cols: 1, rows: 2, label: "Two, stacked" },
    { id: "4", cells: 4, cols: 2, rows: 2, label: "Four" },
  ];
  const SPLIT_BY_ID = Object.fromEntries(SPLITS.map((s) => [s.id, s]));

  function splitRead() {
    const id = read(LS_SPLIT, "1");
    return SPLIT_BY_ID[id] ? id : "1";
  }

  /** A tiny picture of the arrangement, drawn from its own numbers. */
  function splitGlyph(sp) {
    const w = 22, h = 16, g = 1.5;
    const cw = (w - g * (sp.cols - 1)) / sp.cols;
    const ch = (h - g * (sp.rows - 1)) / sp.rows;
    let out = "";
    for (let r = 0; r < sp.rows; r++) {
      for (let c = 0; c < sp.cols; c++) {
        if (r * sp.cols + c >= sp.cells) continue;
        out += `<rect x="${(1 + c * (cw + g)).toFixed(1)}" y="${(4 + r * (ch + g)).toFixed(1)}"
          width="${cw.toFixed(1)}" height="${ch.toFixed(1)}" rx="1.5" />`;
      }
    }
    return `<svg class="tvl-glyph" viewBox="0 0 24 24" aria-hidden="true"
      fill="currentColor" focusable="false">${out}</svg>`;
  }

  function layoutsRead() {
    const lib = global.AurionChartLayouts;
    if (!lib) return [];
    try { return lib.list(JSON.parse(localStorage.getItem(LS_LAYOUTS) || "[]")); }
    catch (e) { return []; }
  }

  function layoutsWrite(next) {
    try { localStorage.setItem(LS_LAYOUTS, JSON.stringify(next)); } catch (e) { /* private mode */ }
    return next;
  }

  /**
   * The layouts menu.
   *
   * Save sits at the top because it is what the trader came for the
   * first several times they open this; the list below it is empty
   * until then, and an empty menu whose only action is at the bottom
   * reads as a menu that is broken.
   */
  function menuLayouts() {
    const lib = global.AurionChartLayouts;
    if (!lib) return "";
    const saved = layoutsRead();
    const c = ui.chart || {};
    const rows = saved.map((l) => {
      const d = lib.describe(l);
      const here = lib.matches(l, c, ui.ctx || {});
      const facts = [d.symbol, d.timeframe,
        d.indicators ? tt("chart.layout_n_ind", "{n} indicators").replace("{n}", d.indicators) : ""]
        .filter(Boolean).join(" · ");
      /* The tick is .tvl-tick, not .tvm-tick.
         Reported: "when I save a layout a huge tick appears and my
         layout is not shown." It was shown - behind a 24px SVG with
         no size rule of its own, because the only rule that sizes
         that class is written for .tvm-row and this is a .tvl-row.
         An unsized inline SVG takes the width of its box, so the mark
         meaning "this is the layout you are on" grew to fill the
         menu and covered the name it was marking. */
      return `<div class="tvl-row${here ? " on" : ""}" data-layout="${esc(l.id)}">
        <button type="button" class="tvl-open" data-layout-load="${esc(l.id)}">
          ${here ? svg(I.tick, "tvl-tick") : `<span class="tvl-dot"></span>`}
          <span class="tvm-text"><b>${esc(l.name)}</b><small>${esc(facts)}</small></span>
        </button>
        <button type="button" class="tv-icon tiny" data-layout-rename="${esc(l.id)}"
          title="${esc(tt("chart.layout_rename", "Rename"))}"
          aria-label="${esc(tt("chart.layout_rename", "Rename"))} ${esc(l.name)}">${svg(I.rename)}</button>
        <button type="button" class="tv-icon tiny" data-layout-update="${esc(l.id)}"
          title="${esc(tt("chart.layout_update", "Save this chart over it"))}"
          aria-label="${esc(tt("chart.layout_update", "Save this chart over it"))} ${esc(l.name)}">${svg(I.save)}</button>
        <button type="button" class="tv-icon tiny danger" data-layout-del="${esc(l.id)}"
          title="${esc(tt("common.delete", "Remove"))}"
          aria-label="${esc(tt("common.delete", "Remove"))} ${esc(l.name)}">${svg(I.trash)}</button>
      </div>`;
    }).join("");
    const suggestion = lib.autoName(lib.snapshot(c, ui.ctx || {}, ""));
    /* The split comes FIRST, and that is the correction.
     *
     * This menu was built for saved workspaces, and a trader opening
     * something called "Layouts" is looking for the thing every chart
     * site means by the word: more than one chart on the screen at
     * once. Reported exactly that way - "I want to put several charts
     * together and I can't". The saved-workspace list is still here,
     * under it, where it reads as the second meaning rather than as
     * the only one. */
    const now = splitRead();
    /* ---- an arrangement it cannot fill is not offered ----------------
     *
     * Asked for: "make the layout option smarter - if there is only
     * one chart the option should be off, and if there are only two
     * charts it should not open four."
     *
     * A pane opens on an instrument no other pane is showing; that is
     * a rule of this stage, not a preference (freeSymbol, above). So
     * the number of markets attached to the desk is a hard ceiling on
     * the number of frames, and asking for four over a desk with two
     * instruments produced two charts and two empty boxes - which is
     * what "it does not work" meant. The ceiling is now read before
     * the menu is drawn: anything above it is shown disabled, with
     * the reason on it, rather than being offered and then failing.
     *
     * Shown rather than hidden on purpose. A trader who attaches a
     * third expert should be able to see that four became possible,
     * which they cannot if the button was never there. */
    const haveSyms = ((ui.ctx && ui.ctx.symbols) || []).filter((x) => x && x.symbol).length;
    /* No list at all means the desk has not published one yet - at
       that point nothing is known, and guessing "one" would grey out
       a working control. Only a list we have counted constrains. */
    const ceiling = haveSyms > 0 ? haveSyms : Infinity;
    const splits = SPLITS.map((sp) => {
      const tooBig = sp.cells > ceiling;
      const name = tt("chart.split_" + sp.id, sp.label);
      const why = tooBig
        ? tt("chart.split_need", "Needs {n} instruments; this desk has {have}")
            .replace("{n}", String(sp.cells)).replace("{have}", String(haveSyms))
        : name;
      return `<button type="button"
      class="tvl-split${sp.id === now ? " on" : ""}" data-split="${sp.id}"
      aria-pressed="${sp.id === now}"${tooBig ? " disabled" : ""}
      title="${esc(why)}">
      ${splitGlyph(sp)}<span>${esc(name)}</span>
    </button>`;
    }).join("");

    /* ---- whose charts these are -----------------------------------
     *
     * Asked for: "write the instrument names in the header of the
     * layouts window." The menu talks about "this chart" and "the
     * first chart" throughout, and with four frames on the stage
     * there was nothing in it that said which four markets those
     * words meant. The names of the frames, in frame order. */
    const onStage = [...document.querySelectorAll(".tv-cell:not([hidden]) [data-cell-sym]")]
      .map((b) => b.dataset.value).filter(Boolean);
    const head = onStage.length
      ? `<div class="tvl-head" title="${esc(onStage.join(" \u00b7 "))}">
          ${onStage.map((s) => `<span class="tvl-chip">${esc(s)}</span>`).join("")}
        </div>`
      : "";

    return `${head}<div class="tvm-sec">${esc(tt("chart.split", "Charts on screen"))}</div>
      <div class="tvl-splits" role="group" aria-label="${esc(tt("chart.split", "Charts on screen"))}">${splits}</div>
      <p class="tvm-note">${esc(tt("chart.split_hint", "The first chart keeps the tools and the drawings. The others are for watching - each one picks its own instrument and interval."))}</p>
      <div class="tvm-sec">${esc(tt("chart.layout_save", "Save this layout"))}</div>
      <div class="tvl-save">
        <input type="text" id="tv-layout-name" class="tvl-name" maxlength="${lib.NAME_MAX}"
               autocomplete="off" placeholder="${esc(suggestion)}"
               aria-label="${esc(tt("chart.layout_name", "Layout name"))}" />
        <button type="button" class="btn primary tiny tvl-savebtn" id="tv-layout-save"
                title="${esc(tt("common.save", "Save"))}">${svg(I.save)}<span class="tvb-label">${esc(tt("common.save", "Save"))}</span></button>
      </div>
      <p class="tvm-note">${esc(tt("chart.layout_hint", "The interval, the candle type, the indicators and the scales. Drawings stay with their instrument."))}</p>
      ${saved.length ? `<div class="tvm-sec">${esc(tt("chart.layout_saved", "Saved"))}</div>${rows}`
        : `<p class="tvm-note">${esc(tt("chart.layout_none", "Nothing saved yet."))}</p>`}`;
  }

  /**
   * Put a saved layout back on the chart.
   *
   * The indicators are cleared and rebuilt rather than diffed: a diff
   * would have to decide what "the same indicator with different
   * parameters" means, and getting that wrong leaves the chart holding
   * something the trader did not save and cannot see the origin of.
   *
   * The symbol and the interval are handed back to the desk, not set
   * here - both of them re-chart, which is the desk's job.
   */
  function applyLayout(l) {
    const lib = global.AurionChartLayouts;
    const c = ui.chart;
    if (!lib || !c || !l) return;
    l = lib.normalise(l);
    c.setType(l.type);
    c.setGrid(l.grid);
    c.setCrosshair(l.crosshair);
    c.setMagnet(l.magnet);
    c.setSnapTime(l.snapTime);
    c.setAutoScale(l.scale.auto);
    c.setLogScale(l.scale.log);
    c.setPercentScale(l.scale.percent);
    c.setInvertScale(l.scale.invert);
    (c.indicators || []).slice().forEach((ind) => c.removeIndicator(ind.id));
    l.indicators.forEach((ind) => {
      const added = c.addIndicator(ind.type, ind.params);
      if (added && ind.visible === false) c.updateIndicator(added.id, { visible: false });
    });
    const lbl = $("tv-type-label");
    const def = CHART_TYPES.find((x) => x.id === c.type);
    if (lbl && def) lbl.textContent = nameOf("type", def);
    const name = $("tv-layout-label");
    if (name) name.textContent = l.name;
    if (l.timeframe && l.timeframe !== ui.ctx.timeframe && ui.ctx.onTimeframe) ui.ctx.onTimeframe(l.timeframe);
    else if (l.symbol && l.symbol !== ui.ctx.symbol && ui.ctx.onSymbol) ui.ctx.onSymbol(l.symbol);
    markTool();
  }

  /**
   * Save what is on screen under the name in the box.
   *
   * An empty box saves under the instrument and interval rather than
   * refusing: the trader has already decided to save, and making them
   * think of a name first is a dialog standing between them and the
   * thing they asked for.
   */
  /**
   * Put N charts on the stage.
   *
   * The cells are built here and FILLED by the desk: this file owns
   * the workspace's shape, and only app.js knows how to get bars for
   * a symbol, what the tick stream is and which instruments are
   * attached. So the stage emits the frames and calls back once, and
   * the desk puts a chart in each of them.
   *
   * The first cell is never rebuilt. It is #tv-chartbox - the chart
   * the rail draws on, the one holding the trader's drawings and the
   * one the order ticket points at - and tearing it down to change a
   * grid would throw all of that away to move a wall.
   */
  /**
   * How many panes an arrangement can actually fill.
   *
   * Reported: "the four-chart arrangement has to follow the number of
   * charts - with more than four show four, with three show three."
   * A pane with nothing to put in it is not a quarter of a workspace,
   * it is an empty box taking a quarter of the screen, so the grid is
   * capped at the number of attached charts and reshaped to suit: a
   * three-chart four-up is a row of three, not a two-by-two with a
   * hole in it.
   */
  function stageShape(sp) {
    const have = ((ui.ctx && ui.ctx.symbols) || []).length;
    const cells = have ? Math.max(1, Math.min(sp.cells, have)) : sp.cells;
    if (cells === sp.cells) return sp;
    if (cells <= 1) return { ...sp, cells: 1, cols: 1, rows: 1 };
    if (cells === 2) return { ...sp, cells: 2, cols: 2, rows: 1 };
    return { ...sp, cells: 3, cols: 3, rows: 1 };
  }
  ui.stageShape = stageShape;

  /**
   * No market twice on one stage.
   *
   * Walks the frames in order and leaves the first claim on each
   * market alone; a later frame holding the same one is moved to an
   * attached chart nobody has. If every attached chart is already up
   * - four frames, three charts - the duplicate is left as it is,
   * because an empty frame is worse than a repeated one and there is
   * nothing else to put there.
   *
   * Cell one is never the one that moves: it is the chart the trader
   * opened from the EA list, and re-pointing it would be the desk
   * changing the chart they asked for behind their back.
   */
  function dedupeCells(cells) {
    const n = Number(cells) || 1;
    if (n < 2) return;
    const all = ((ui.ctx && ui.ctx.symbols) || []).map((s) => s.symbol).filter(Boolean);
    const seen = new Set();
    for (let i = 1; i <= n; i++) {
      const host = document.querySelector(`[data-cell-sym="${i}"]`);
      if (!host) continue;
      const sym = host.dataset.value || "";
      if (sym && !seen.has(sym)) { seen.add(sym); continue; }
      const free = all.find((s) => !seen.has(s));
      if (!free) continue;
      setPickerLabel(host, free);
      seen.add(free);
    }
    cellsSave();
  }

  /** How many frames this desk has the instruments to fill. */
  function splitCeiling() {
    const n = ((ui.ctx && ui.ctx.symbols) || []).filter((x) => x && x.symbol).length;
    return n > 0 ? n : Infinity;
  }

  function applySplit(id) {
    /* The menu greys these out, but a menu can be stale - the desk
       may have lost an expert since it was drawn - and the keyboard
       and the saved layouts reach this directly. One answer, here. */
    const asked = SPLIT_BY_ID[id];
    if (asked && asked.cells > splitCeiling()) return;
    /* Rearranging the stage takes every floating sheet with it. They
       are parented to <body> and survive the rebuild below, so they
       have to be closed here rather than left to the stage. */
    sweepFloating();
    const want = SPLIT_BY_ID[id] || SPLIT_BY_ID["1"];
    const stage = $("tv-stage");
    if (!stage) return;
    /* The id the trader chose is what gets remembered, even when
       there are not enough charts to fill it today: attach a fourth
       and the four-up they picked is still their four-up. */
    write(LS_SPLIT, want.id);
    const sp = stageShape(want);
    stage.dataset.split = want.id;
    stage.dataset.cells = String(sp.cells);
    stage.style.setProperty("--tv-cols", String(sp.cols));
    stage.style.setProperty("--tv-rows", String(sp.rows));

    /* The companions only. The main cell is a .tv-cell too now - it
       wears the same chrome as the rest, which is the whole point -
       so every count and every sweep here has to say so, or cell one
       would be hidden the moment the stage went back to a single
       chart. */
    const have = stage.querySelectorAll(".tv-cell:not(.tv-cell-main)").length;
    for (let i = have; i < sp.cells - 1; i++) stage.appendChild(cellEl(i + 2));
    stage.querySelectorAll(".tv-cell:not(.tv-cell-main)").forEach((el, i) => {
      /* Hidden rather than removed, so a trader flipping between two
         and four does not lose the instruments they chose for cells
         three and four on the way past. */
      el.hidden = i + 1 >= sp.cells;
    });
    /* One chart fills the stage on its own, so "full screen this
       chart" has nothing to say - and leaving a maximised cell behind
       on the way down to a single chart would hide the chart that is
       left. */
    if (sp.cells === 1 && stage.dataset.max) maximiseCell(Number(stage.dataset.max));
    /* Two frames showing one market is not an arrangement, it is the
       same chart twice. Said again this round: "there must not be a
       repeated instrument in an arrangement." Picking enforces it by
       swapping; this is the other way in - frames that were put away
       keep their market, so coming back up to four can bring a
       duplicate with it. */
    dedupeCells(sp.cells);
    placeMainHeader(sp.cells);
    selectCell(sp.cells === 1 ? 1 : (Number(stage.dataset.sel) || 1));
    if (ui.ctx && ui.ctx.onSplit) ui.ctx.onSplit(sp, cellStates(stage));
    if (ui.chart && typeof ui.chart.resize === "function") ui.chart.resize();
  }

  /**
   * Where the main chart's header lives: the bar, or the chart.
   *
   * Reported: "when there is a single chart the header should be as
   * it was." With one chart the page header and the chart header are
   * two strips saying things about the same chart, and the instrument
   * in the lower one cannot be referring to anything else. So the
   * element is MOVED - not duplicated, not rebuilt - into the bar,
   * and moved back into its cell as soon as there is a second chart
   * for it to be distinguished from.
   */
  function placeMainHeader(cells) {
    placeHeaders(cells);
  }

  /**
   * Where each chart's header lives: its own chart, or the page bar.
   *
   * Two cases send a header upstairs, and they are the same case.
   * With a single chart there is nothing for the header to be
   * distinguished from, and with one chart maximised there is nothing
   * else on screen - either way the page bar and the chart header are
   * two strips describing the one chart, and the lower one is just
   * height taken off the candles.
   *
   * Asked for in those words: when a chart is put full screen,
   * everything should move up into the header except the full-screen
   * button itself, and move back down when the arrangement returns.
   * So the button is left behind, on the chart, as the way back - a
   * control that moved into the bar with everything else would be a
   * "leave full screen" button in the one place that gives no hint
   * which chart it would leave.
   *
   * The elements are MOVED, never rebuilt. The selects keep their
   * values, the replay button keeps its state, and the handlers are
   * delegated from the stage and the bar alike, so nothing has to be
   * rebound on the way.
   */
  function placeHeaders(cells) {
    const stage = $("tv-stage");
    const slot = $("tv-solo");
    if (!stage || !slot) return;
    const open = [...stage.querySelectorAll(".tv-cell")].filter((el) => !el.hidden);
    const count = Number(cells) || open.length || 1;
    const max = Number(stage.dataset.max) || 0;
    /* Anything still parked in the top bar that does not belong there
       goes home FIRST.
       Reported: "with a single chart the header has two instrument
       drawers, two interval drawers and two replay buttons." It did:
       a maximised pane puts its header in the bar, and the sweep
       below only walks the cells that are open - so when the stage
       dropped back to one chart and the companions were hidden,
       their headers stayed in the slot beside cell one's. */
    [...slot.children].forEach((head) => {
      const hn = Number(head.getAttribute && head.getAttribute("data-cell-top"));
      if (!hn) return;
      const home = stage.querySelector(`.tv-cell[data-cell="${hn}"]`);
      const keep = hn === (Number(cells) <= 1 ? 1 : max);
      if (keep || !home) return;
      const btn = document.querySelector(`[data-cell-max="${hn}"]`);
      if (btn && btn.classList.contains("tv-cell-maxfloat")) {
        btn.classList.remove("tv-cell-maxfloat");
        head.appendChild(btn);
      }
      /* And its replay button, which is parked with the settings
         while that header is the solo one. */
      const rep = document.querySelector(`[data-cell-replay="${hn}"]`);
      if (rep && rep.classList.contains("tv-cell-btn-kit")) {
        rep.classList.remove("tv-cell-btn-kit");
        head.insertBefore(rep, btn && btn.parentElement === head ? btn : null);
      }
      head.classList.remove("is-solo");
      home.insertBefore(head, home.firstChild);
    });
    /* One chart on the stage: cell one. One chart maximised: that
       one. Otherwise every header stays with its own chart. */
    const up = count <= 1 ? 1 : max;

    open.forEach((cell) => {
      const n = Number(cell.dataset.cell);
      const head = document.querySelector(`[data-cell-top="${n}"]`);
      if (!head) return;
      const btn = document.querySelector(`[data-cell-max="${n}"]`);
      /* With a single chart there is no arrangement to come back to,
         so there is nothing for the button to say. Reported: the
         full-screen button is still there in the one-chart layout. */
      if (btn) btn.hidden = count <= 1;
      const solo = n === up;
      /* Replay, with the rest of the chart's switches.
       *
       * Reported: "move the replay button in the header over to the
       * other settings - it is sitting in the middle of the bar."
       * It was: the header carries a spacer, so once the header is
       * hoisted into the top bar the only thing after that spacer -
       * replay - landed in the middle of the page, a long way from
       * the switches it belongs with. With the header back inside
       * its own pane the button is where it has always been. */
      const rep = document.querySelector(`[data-cell-replay="${n}"]`);
      const kit = $("tv-kit-inline");
      if (solo) {
        if (btn && btn.parentElement !== cell) {
          btn.classList.add("tv-cell-maxfloat");
          cell.appendChild(btn);
        }
        if (rep && kit && rep.parentElement !== kit) {
          rep.classList.add("tv-cell-btn-kit");
          kit.insertBefore(rep, kit.firstChild);
        }
        if (head.parentElement !== slot) { slot.appendChild(head); flyHeader(head); }
      } else {
        if (btn && btn.classList.contains("tv-cell-maxfloat")) {
          btn.classList.remove("tv-cell-maxfloat");
          head.appendChild(btn);
        }
        if (rep && rep.classList.contains("tv-cell-btn-kit")) {
          rep.classList.remove("tv-cell-btn-kit");
          head.insertBefore(rep, btn && btn.parentElement === head ? btn : null);
        }
        if (head.parentElement !== cell) { cell.insertBefore(head, cell.firstChild); flyHeader(head); }
      }
      head.classList.toggle("is-solo", solo);
    });

    /* The DRAWING tools act on one chart, so they are offered when
       there is one chart to act on: a single-chart stage, or one pane
       blown up to full screen. Asked for: "in the multi-chart
       arrangements the tool menu must not be shown - only in full
       screen and in the single chart." */
    const tools = count <= 1 || Boolean(max);
    /* The chart's SETTINGS menus are a different thing and they are
       always in the header. Asked for next: "put the chart settings
       that are in the header in full screen into the multi-chart
       arrangements too." They act on the selected pane, which is
       exactly what makes them safe to offer with four charts up -
       and with the panel button gone there was no way to reach them
       at all, which is why the signals switch could not be used. */
    placeKit(true, true);
    /* The tools are the workspace chart's, and only the workspace
       chart can be drawn on. Reported: in a multi-chart arrangement
       the drawing tools do not really do anything - hide them above
       two charts. At four, a rail of twenty tools beside four panes
       is a column of controls that act on a quarter of the screen,
       which is worse than not offering them. */
    const tv = $("tv");
    if (tv) tv.classList.toggle("no-tools", !tools);
  }

  /**
   * The chart-tool buttons: in the page bar, or in their panel.
   *
   * Same move as the headers above and for the same reason. With one
   * chart in view there is no question which chart a menu would act
   * on, so the menus belong in the bar where they were before the
   * stage could be split; with several, they stay in the panel and
   * act on the selected pane.
   */
  function placeKit(solo, tools) {
    /* The buttons are about to change parents; a menu anchored to
       one of them would be left pointing at where it used to be. */
    if (ui.menu) closeMenu();
    const pop = $("tv-kit-pop");
    const bar = $("tv-kit-inline");
    const btn = $("tv-kit");
    if (!pop || !bar) return;
    if (solo) {
      if (pop.childElementCount) {
        while (pop.firstChild) bar.appendChild(pop.firstChild);
        flyHeader(bar);
      }
      pop.hidden = true;
      if (btn) { btn.hidden = true; btn.setAttribute("aria-expanded", "false"); }
    } else {
      if (bar.childElementCount) {
        while (bar.firstChild) pop.appendChild(bar.firstChild);
        flyHeader(pop);
      }
      /* With several charts up there is nothing for the panel to act
         on, so the button that opens it goes too - an opener for a
         menu that cannot be offered is just a dead control. */
      if (btn) {
        btn.hidden = tools === false;
        if (btn.hidden) btn.setAttribute("aria-expanded", "false");
      }
      if (tools === false) pop.hidden = true;
    }
    bar.classList.toggle("is-on", Boolean(solo));
  }

  /* The move, made visible.
   *
   * A header that teleports between two strips reads as a header that
   * disappeared and a different one that appeared. One short class,
   * removed when the animation ends, is enough for the eye to follow
   * the same row from one place to the other - and it is a class
   * rather than an inline style so that the reduced-motion block at
   * the foot of the sheet can switch the whole thing off in one
   * place. */
  function flyHeader(head) {
    if (!head || !head.classList) return;
    head.classList.remove("is-flying");
    /* Any element that has just changed parents, not only a header. */
    /* Reading a layout property restarts the animation; without it a
       second move inside the same frame plays nothing. */
    void head.offsetWidth;
    head.classList.add("is-flying");
    setTimeout(() => head.classList.remove("is-flying"), 420);
  }

  /**
   * Which chart the tools are pointed at.
   *
   * Asked for: "in the multi-chart arrangement make the chart I click
   * on the selected one, and let me apply settings to the one I
   * selected." A split where every menu silently drove the first
   * chart made the other three read-only pictures.
   *
   * The selection is the stage's own state, so the CSS can ring the
   * chosen pane without anything else having to know, and it always
   * resolves to cell one when there is only one chart to choose.
   */
  function selectCell(n) {
    const stage = $("tv-stage");
    if (!stage) return;
    const cells = [...stage.querySelectorAll(".tv-cell")].filter((el) => !el.hidden);
    const want = cells.some((el) => Number(el.dataset.cell) === Number(n)) ? Number(n) : 1;
    /* ---- choosing the pane you are already in is not a change -------
     *
     * Reported: "I press play, I press the X, I try to drag the
     * scrubber - none of the transport does anything."
     *
     * This runs from a CAPTURING pointerdown on the whole desk, so it
     * also runs for a pointerdown on the transport, which lives in
     * that same cell's footer. It then called refresh(), refresh()
     * called renderReplay(), and renderReplay() rewrote the footer -
     * destroying, between pointerdown and pointerup, the very button
     * the finger was on. A browser fires no click when the element
     * pressed is gone by the time the button comes up, and a range
     * input replaced mid-gesture stops being dragged. So every
     * control on the strip was dead, and had been dead since the
     * pane selection was added, for exactly as long as it took to
     * press one.
     *
     * Re-selecting the pane that is already selected has nothing to
     * repaint: the one thing it did was break the gesture. */
    const same = ui.sel === want && stage.dataset.sel === String(want)
      && cells.some((el) => Number(el.dataset.cell) === want && el.classList.contains("is-sel"));
    if (same) return;
    stage.dataset.sel = String(want);
    ui.sel = want;
    cells.forEach((el) => el.classList.toggle("is-sel", Number(el.dataset.cell) === want));
    stage.querySelectorAll(".tv-cell[hidden]").forEach((el) => el.classList.remove("is-sel"));
    /* Everything on screen now describes a different chart.
     *
     * This used to re-render the Properties pane and nothing else, so
     * the Properties tab was the only part of the workspace that
     * admitted the selection had moved: the objects list went on
     * listing cell one's drawings - "selecting a pane that has
     * drawings should fill the objects list for THAT pane" - and the
     * undo and redo buttons went on reporting cell one's history.
     * refresh() is the one function that repaints all of it. */
    try { refresh(); } catch (e) { /* the panel may not be built yet */ }
    /* And the desk's own furniture: the order ticket, the activity
       notes and the analysis line belong to the pane in focus too,
       and only the desk knows how to repaint them. */
    try {
      if (ui.ctx && ui.ctx.onSelectCell) {
        ui.ctx.onSelectCell(want, cellSymbolAt(want), cellTimeframeAt(want));
      }
    } catch (e) { /* the desk may not be listening */ }
  }

  /** What one cell's header says it is showing. Cell one is the
   *  workspace's own chart, whose instrument is the desk's. */
  function cellSymbolAt(n) {
    const el = document.querySelector(`[data-cell-sym="${n}"]`);
    const v = el && el.dataset ? String(el.dataset.value || "") : "";
    return v || (n === 1 ? String((ui.ctx && ui.ctx.symbol) || "") : "");
  }

  function cellTimeframeAt(n) {
    const el = document.querySelector(`[data-cell-tf="${n}"]`);
    const v = el ? String((el.dataset && el.dataset.value) || el.value || "") : "";
    return v || (n === 1 ? String((ui.ctx && ui.ctx.timeframe) || "") : "");
  }

  /**
   * The chart object the menus act on: the selected one.
   *
   * Cell one is the workspace's own chart; a companion is a plain
   * chart the desk mounted on that cell's canvas. Both answer the
   * same drawing calls, which is what makes "apply this to the pane I
   * picked" a one-line idea rather than a second code path.
   */
  /** The chart mounted on one cell. Cell one is the workspace's own. */
  function chartOfCell(n) {
    if (Number(n) === 1) return ui.chart;
    const cv = document.querySelector(`[data-cell-cv="${Number(n)}"]`);
    return (cv && cv._splitChart) || null;
  }
  ui.chartOfCell = chartOfCell;

  function targetChart() {
    const n = Number((($("tv-stage") || {}).dataset || {}).sel) || 1;
    if (n === 1) return ui.chart;
    const cv = document.querySelector(`[data-cell-cv="${n}"]`);
    return (cv && cv._splitChart) || ui.chart;
  }
  ui.targetChart = targetChart;

  /** One interval coarser than this one, or the same at the top. */
  /** The instruments already on the stage, main chart included. */
  /**
   * How many frames the current arrangement actually shows.
   *
   * NOT document.querySelectorAll(".tv-cell:not([hidden])"): a
   * companion that is out of the arrangement can be out of it by the
   * hidden attribute, by a CSS rule on data-split, or by having its
   * header parked in the page bar while one chart is maximised. All
   * three looked "on the stage" to a DOM query, which is why a pick
   * could be refused against a pane nobody could see.
   *
   * The arrangement knows. Cells one to N are shown and the rest are
   * remembered state, whatever the DOM happens to say.
   */
  function cellsShown() {
    const sp = SPLIT_BY_ID[splitRead()];
    return (sp && sp.cells) || 1;
  }

  /** Is cell n part of the arrangement on screen right now? */
  function cellOnStage(n) {
    return Number(n) >= 1 && Number(n) <= cellsShown();
  }
  ui.cellsShown = cellsShown;

  /* The markets the CURRENT ARRANGEMENT is showing. Frames that are
     put away still hold what they had last time, and counting those
     is how a four-frame stage ran out of markets to offer. */
  function stageSymbols() {
    const on = new Set();
    document.querySelectorAll("[data-cell-sym]").forEach((b) => {
      if (!cellOnStage(b.dataset.cellSym)) return;
      if (b.dataset.value) on.add(b.dataset.value);
    });
    return on;
  }

  /** The first attached instrument no pane is showing yet. */
  function freeSymbol() {
    const used = stageSymbols();
    const all = (ui.ctx && ui.ctx.symbols) || [];
    const free = all.find((s) => s.symbol && !used.has(s.symbol));
    return (free && free.symbol) || (ui.ctx && ui.ctx.symbol) || "";
  }

  function nextTimeframe(id) {
    const at = TIMEFRAMES.findIndex((t) => t.id === id);
    if (at < 0) return id || "M15";
    return (TIMEFRAMES[at + 1] || TIMEFRAMES[at]).id;
  }

  const cellTopHtml = (n, o) => global.AurionChartUI.cellTopHtml(n, o);
  const cellFootHtml = (n) => global.AurionChartUI.cellFootHtml(n);
  const cellNavHtml = (n) => global.AurionChartUI.cellNavHtml(n);

  function cellEl(n) {
    const el = document.createElement("div");
    el.className = "tv-cell";
    el.dataset.cell = String(n);
    /* What this pane was last set to, if it has been used before. */
    const kept = cellsRead()[String(n)] || {};
    el.innerHTML = cellTopHtml(n, {
      ...kept,
      /* A companion opens on an instrument no other pane is showing.
         Asked for: "make it so the same instrument cannot be seen in
         two panes." Two frames of the same market side by side is a
         split that has thrown away one of its halves - and if the
         desk has only one instrument attached, that one is used and
         the trader can see why. */
      symbol: kept.symbol || freeSymbol(),
      timeframe: kept.timeframe || nextTimeframe((ui.ctx && ui.ctx.timeframe) || ""),
    })
      + `<div class="tv-cell-box"><canvas data-cell-cv="${n}"></canvas>${cellNavHtml(n)}</div>`
      + cellFootHtml(n);
    return el;
  }

  /** What each companion cell is currently set to, for the desk. */
  function cellStates(stage) {
    return [...stage.querySelectorAll(".tv-cell:not(.tv-cell-main)")].map((el) => ({
      n: Number(el.dataset.cell),
      on: !el.hidden,
      symbol: el.querySelector("[data-cell-sym]")?.dataset.value || "",
      timeframe: el.querySelector("[data-cell-tf]")?.dataset.value || "",
      canvas: el.querySelector("[data-cell-cv]"),
    }));
  }

  /* ---------------------------------------------------------------
     One chart, filling the stage.

     Asked for: "add a way, in the multi-chart arrangement, to put one
     chart full screen and bring it back again, for all of the charts."
     It is a state on the stage rather than the browser's fullscreen:
     the trader wants THIS frame to have the room, with the rail, the
     panel and the positions dock all still there, which element
     fullscreen would take away.

     Pressing the same button again restores the arrangement, and so
     does Escape; the split itself is untouched, so what comes back is
     exactly what was there before.
     --------------------------------------------------------------- */
  function maximiseCell(n) {
    const stage = $("tv-stage");
    if (!stage) return;
    const want = stage.dataset.max === String(n) ? 0 : n;
    if (want) stage.dataset.max = String(want);
    else delete stage.dataset.max;
    stage.querySelectorAll(".tv-cell").forEach((el) => {
      const on = want && Number(el.dataset.cell) === want;
      el.classList.toggle("is-max", Boolean(on));
      const btn = el.querySelector("[data-cell-max]");
      if (btn) {
        btn.setAttribute("aria-pressed", on ? "true" : "false");
        btn.innerHTML = svg(on ? I.shrink : I.expand);
        const label = tt(on ? "chart.cell_min" : "chart.cell_max",
          on ? "Back to the arrangement" : "Full screen this chart");
        btn.title = label;
        btn.setAttribute("aria-label", label);
      }
    });
    /* Full screen moves this chart's own header into the page bar,
       and leaving puts it back. */
    placeHeaders();
    /* Every canvas on the stage has just changed size. */
    if (ui.chart && typeof ui.chart.resize === "function") ui.chart.resize();
    if (ui.ctx && ui.ctx.onSplit) ui.ctx.onSplit(SPLIT_BY_ID[splitRead()], cellStates(stage));
  }

  /**
   * Replay, per chart, from the chart's own header.
   *
   * Reported: "instead of showing replay inside Trade, show it in the
   * footer of each of the charts, even when there is only one chart."
   *
   * Cell one is the workspace's own chart, so it drives the replay
   * engine that is already here. A companion is a frame the desk
   * fills, so its transport is handed to the desk through
   * ctx.onCellReplay - this file does not know where its bars came
   * from and must not guess.
   */
  function toggleCellReplay(n) {
    if (n === 1) {
      const c = ui.chart;
      if (c && c.replay) {
        replayHalt();
        c.stopReplay();
        replaySession(false);
        return;
      }
      startMainReplay();
      return;
    }
    if (ui.ctx && typeof ui.ctx.onCellReplay === "function") ui.ctx.onCellReplay(n, "toggle");
  }

  /**
   * Hand each cell header's two controls to the desk.
   *
   * The instrument mount is filled with the markets picker and bound
   * with the desk's own binder; the interval is a <select> the desk
   * upgrades into its standard dropdown. Both are idempotent - a cell
   * is wired once, however many times the stage is rebuilt around it.
   */
  /**
   * Is there anything for an instrument drawer to offer?
   *
   * Asked for: "when there are only one to four charts in total, the
   * drawer for choosing the instrument must not be on the chart page
   * at all." Which is the same sentence as: a pane may not show a
   * market another pane is already showing, so with four attached
   * charts and four frames every row in that drawer is disabled and
   * the drawer is a button that can only say no. With one attached
   * chart it is worse - it opens on the market you are looking at.
   *
   * So the drawer appears when there is somewhere to go: more
   * attached charts than frames on the stage. Otherwise the header
   * writes the name as text, which is what the trader wanted it to
   * say anyway.
   */

  function pickerUseful() {
    const have = ((ui.ctx || {}).symbols || []).length;
    /* ---- and this is the correction --------------------------------
     *
     * This used to return false whenever the arrangement had as many
     * frames as there are attached charts, on the reasoning that
     * every row in the drawer would be disabled anyway. Then picking
     * started SWAPPING instead of refusing, and that reasoning died:
     * with four charts in four frames the drawer is how a trader
     * moves gold from the bottom-right frame to the top-left one.
     * Leaving it out is how "I still cannot change the symbol from
     * the drawer" happened again - on exactly the four-chart desk
     * that was supposed to be tidier without it.
     *
     * One attached chart is the only case where there is genuinely
     * nothing to choose and nothing to swap. Then the header writes
     * the name as text. */
    if (!have) return true;
    return have > 1;
  }

  function mountCellPickers(root) {
    const scope = root || document;
    const ctx = ui.ctx || {};
    const useful = pickerUseful();
    scope.querySelectorAll("[data-pick-id]").forEach((host) => {
      const n = Number(host.getAttribute("data-cell-sym")) || 1;
      /* The name is still written, drawer or no drawer - item four of
         the same report. A plain face, no button, no popover. */
      if (!useful) {
        host.dataset.mounted = "";
        host.classList.add("is-plain");
        host.innerHTML = `<span class="sympick-cur">${esc(host.dataset.value || "")}</span>`;
        return;
      }
      if (host.dataset.mounted === "1") return;
      host.classList.remove("is-plain");
      if (typeof ctx.mountPicker !== "function") return;
      host.dataset.mounted = "1";
      ctx.mountPicker(host, {
        id: host.dataset.pickId,
        /* The element, not just its id. A desk that has been through
           a rebuild can have two elements answering to one id for as
           long as it takes the old one to be swept, and
           getElementById hands back whichever comes first in the
           document - which is how a drawer ended up wired to a
           header that is no longer on screen while the one the
           trader can see did nothing at all. */
        root: host,
        current: () => host.dataset.value || "",
        /* ---- nothing in this drawer is refused any more -----------
         *
         * It used to list the markets already on the stage as taken,
         * and pickCellSymbol refused them on top of that. Two panes
         * showing one market is still not wanted - but "you may not
         * have this" is the wrong answer to a trader who wants gold
         * in THIS frame. The right one is to swap: the pane that had
         * it takes the one this frame is giving up, both change at
         * once, and no market is ever shown twice.
         *
         * Asked for in those words: any symbol that is not currently
         * displayed must be pickable, and a layout of three must not
         * end up with one market in two frames. */
        taken: () => [],
        onPick: (sym) => pickCellSymbol(n, sym),
      });
    });
    scope.querySelectorAll("select[data-cell-tf]").forEach((sel) => {
      if (sel.dataset.mounted === "1") return;
      sel.dataset.mounted = "1";
      const n = Number(sel.getAttribute("data-cell-tf")) || 1;
      if (sel.dataset.value) sel.value = sel.dataset.value;
      sel.addEventListener("change", () => {
        sel.dataset.value = sel.value;
        pickCellTimeframe(n, sel.value);
      });
      if (typeof ctx.enhance === "function") ctx.enhance(sel.parentNode || sel);
    });
  }
  ui.mountCellPickers = mountCellPickers;

  function pickCellTimeframe(n, id) {
    const def = TIMEFRAMES.find((t) => t.id === id);
    if (!def) return;
    const btn = document.querySelector(`[data-cell-tf="${n}"]`);
    if (btn) setPickerLabel(btn, def.id, def.short);
    cellsSave();
    if (n === 1) {
      if (id !== ui.ctx.timeframe && ui.ctx.onTimeframe) ui.ctx.onTimeframe(id);
      return;
    }
    const stage = $("tv-stage");
    if (stage && ui.ctx.onSplit) ui.ctx.onSplit(SPLIT_BY_ID[splitRead()], cellStates(stage));
  }

  /** Value and face together, on either of the two header controls.
   *
   * One is the desk's picker (a mount whose face is .sympick-cur),
   * the other the desk's dropdown over a <select>. Neither is ours to
   * redraw, so the value is written the way each of them reads it. */
  function setPickerLabel(el, value, text) {
    if (!el) return;
    el.dataset.value = value;
    if (el.tagName === "SELECT") {
      el.value = value;
      /* The desk's dropdown mirrors the native control; telling it
         the value moved is how the face follows. */
      if (typeof el.dispatchEvent === "function") {
        el.dispatchEvent(new Event("aurion:value", { bubbles: true }));
      }
      return;
    }
    const face = el.querySelector(".sympick-cur");
    if (face) face.textContent = String(text === undefined ? value : text);
  }

  /** The header that carries cell n's instrument, wherever it is parked. */
  function symHost(n) {
    return document.querySelector(`[data-cell-sym="${n}"]`);
  }

  /**
   * Put a market in a frame.
   *
   * The rule is still "no market twice on one stage", but it is kept
   * by SWAPPING rather than by refusing. Reported, twice: "whatever I
   * press in the drawer the chart does not change." It did not -
   * every pick that happened to name a market another pane already
   * held was dropped on the floor, and with four frames out of a
   * handful of attached charts that is most picks. Worse, a frame
   * that is not in the current arrangement still holds the market it
   * had last time, so picks were being refused against panes that
   * were not even on screen.
   *
   * Now: a market shown in another FRAME OF THIS ARRANGEMENT trades
   * places with this one; a market held only by a frame that is put
   * away is simply taken.
   */
  function pickCellSymbol(n, symbol) {
    if (!symbol) return;
    const host = symHost(n);
    const was = (host && host.dataset.value) || "";
    if (was === symbol) return;

    const other = [...document.querySelectorAll("[data-cell-sym]")]
      .find((b) => Number(b.dataset.cellSym) !== n && b.dataset.value === symbol
        && cellOnStage(b.dataset.cellSym));
    /* The swap, before anything is saved: the other frame takes what
       this one is giving up. With nothing to give up - a frame that
       was empty - the other one is left alone and the market moves. */
    if (other && was) setPickerLabel(other, was);

    setPickerLabel(host, symbol);
    cellsSave();

    const swapped1 = other && Number(other.dataset.cellSym) === 1;
    if (n === 1 || swapped1) {
      /* Cell one is the workspace's own chart, so its instrument is
         the desk's to change - and that rebuilds the stage, which is
         how the swapped pane is repainted too. */
      const first = n === 1 ? symbol : was;
      if (first && first !== ui.ctx.symbol && ui.ctx.onSymbol) { ui.ctx.onSymbol(first); return; }
    }
    const stage = $("tv-stage");
    if (stage && ui.ctx.onSplit) ui.ctx.onSplit(SPLIT_BY_ID[splitRead()], cellStates(stage));
  }

  /** The footer of one cell, and whether it is showing anything. */
  function cellFoot(n) {
    return document.querySelector(`[data-cell-foot="${n}"]`);
  }

  function saveLayoutFromMenu(menu) {
    const lib = global.AurionChartLayouts;
    const c = targetChart() || ui.chart;
    if (!lib || !c) return;
    const field = menu.querySelector("#tv-layout-name");
    const name = field ? field.value : "";
    /* The selected pane's drawings, not cell one's. Reported: a
       drawing made on the chart the desk was opened from is saved
       into the layout, and a drawing made on one of the other panes
       is not - which is this line having only ever been able to see
       one of the four charts on the stage. */
    const entry = lib.snapshot(c, ui.ctx || {}, name);
    layoutsWrite(lib.save(layoutsRead(), entry));
    const lbl = $("tv-layout-label");
    if (lbl) lbl.textContent = entry.name;
    menu.innerHTML = menuLayouts();
  }

  /* =============================================================== rail == */

  function markTool() {
    const c = targetChart() || ui.chart;
    if (!c) return;
    const active = c.tool === "cursor" && c.crosshair === "dot" ? "dotcursor" : c.tool;
    document.querySelectorAll("#tv-rail [data-tool]").forEach((b) => {
      b.classList.toggle("on", b.dataset.tool === active);
    });
    markRailState();
    const tool = TOOL_BY_ID[active];
    const st = $("tv-status-tool");
    if (st) st.textContent = tool ? nameOf("tool", tool) : tt("chart.mode_navigate", "Navigate");
    const hint = $("tv-status-hint");
    if (hint) {
      const need = global.SHAPE_POINTS ? global.SHAPE_POINTS[c.tool] : null;
      hint.textContent = c.tool === "cursor"
        ? tt("chart.hint_nav", "Scroll to zoom · drag to pan · ctrl + right-drag stretches the candles")
        : need === -1
          ? tt("chart.hint_free", "Press and drag to draw · Esc to cancel")
          : tt("chart.hint_points", "Click {n} points · Esc to cancel").replace("{n}", need || 2);
      if (c.tool !== "cursor" && toolLocked()) {
        hint.textContent += "  ·  " + tt("chart.hint_armed",
          "The tool stays armed · Esc to stop · click a drawing to move it, alt-drag to draw over it");
      }
    }
  }

  /**
   * The three rail switches that had no state on screen.
   *
   * Magnet, lock-all and hide-all all did their job and none of them looked
   * any different afterwards - the two bulk buttons were never marked at
   * all, and the magnet could not show which of its three strengths was on.
   * They are now painted from the engine every time anything changes, which
   * also means they are correct the moment the workspace mounts rather than
   * only after the first click.
   */
  function markRailState() {
    const c = targetChart() || ui.chart;
    if (!c) return;
    const any = c.drawings.length > 0;
    const allLocked = any && c.drawings.every((d) => d.locked);
    const anyHidden = any && c.drawings.some((d) => d.visible === false);

    const mag = $("tv-magnet");
    if (mag) {
      const on = c.magnet !== "off";
      mag.classList.toggle("on", on);
      mag.dataset.level = c.magnet;
      mag.setAttribute("aria-pressed", on ? "true" : "false");
      mag.title = tt("chart.magnet_" + c.magnet, "Magnet: " + c.magnet);
    }

    const tlock = $("tv-toollock");
    if (tlock) {
      const on = toolLocked();
      tlock.classList.toggle("on", on);
      tlock.setAttribute("aria-pressed", on ? "true" : "false");
      tlock.title = on
        ? tt("chart.tool_lock_on", "Tools stay armed until you switch them off")
        : tt("chart.tool_lock_off", "Tools return to the cursor after one shape");
    }

    const lock = $("tv-lockall");
    if (lock) {
      lock.classList.toggle("on", allLocked);
      lock.setAttribute("aria-pressed", allLocked ? "true" : "false");
      lock.disabled = !any;
      lock.innerHTML = svg(allLocked ? I.lock : I.unlock);
      lock.title = allLocked
        ? tt("chart.unlock_all", "Unlock all") : tt("chart.lock_all", "Lock all drawings");
    }

    const hide = $("tv-hideall");
    if (hide) {
      hide.classList.toggle("on", anyHidden);
      hide.setAttribute("aria-pressed", anyHidden ? "true" : "false");
      hide.disabled = !any;
      hide.innerHTML = svg(anyHidden ? I.eyeOff : I.eye);
      hide.title = anyHidden
        ? tt("chart.show_all", "Show all") : tt("chart.hide_all", "Hide all drawings");
    }

    const clear = $("tv-clear");
    if (clear) clear.disabled = !any;
  }

  /**
   * Give a chart the workspace's drawing manners.
   *
   * A companion chart is the same engine with no handlers on it, so
   * it drew a shape and then sat there armed with nothing listening.
   * Reported: "I cannot apply anything to the chart I selected - only
   * to the one I came in on - and I cannot draw on it from the tool
   * menu either." Arming a tool now adopts whichever chart is
   * selected, once, so the rail acts on the pane the trader picked.
   */
  function armChart(c) {
    if (!c || c.__tvArmed) return c;
    c.__tvArmed = true;
    c.opts = c.opts || {};
    c.opts.onToolDone = () => {
      if (STICKY_TOOLS.indexOf(c.tool) >= 0) return;
      if (!toolLocked() && c.tool !== "cursor") pickTool("cursor");
    };
    c.opts.onEdit = () => showDock("props");
    /* A companion was a chart with nothing listening to it: it drew a
       shape and told no one, so the objects list, the properties pane
       and the floating editor all stayed on the chart the trader came
       in on. The workspace's own chart has had this since the start;
       there is no reason a pane should behave differently just
       because an arrangement put it there. */
    const prior = c.opts.onChange;
    c.opts.onChange = () => {
      if (typeof prior === "function") { try { prior(c); } catch (e) { /* */ } }
      refresh();
    };
    return c;
  }

  /**
   * Adopt a chart the desk mounted on one of the cells.
   *
   * Called by app.js the moment a companion chart is built, so that a
   * pane is a full member of the workspace from its first frame
   * rather than from the first time a tool is armed on it. Asked for
   * in those words: "there must be no difference at all between a
   * chart opened through an arrangement and one opened from the chart
   * list."
   */
  function adoptChart(c) {
    armChart(c);
    if (c && c.canvas && !c.canvas.__tvPick) {
      c.canvas.__tvPick = true;
      /* Touching a pane selects it. Otherwise a trader draws on the
         chart they just clicked while the rail, the panel and the
         editor all still describe another one. */
      c.canvas.addEventListener("pointerdown", () => {
        const cell = c.canvas.closest(".tv-cell");
        const n = cell && Number(cell.dataset.cell);
        if (n) selectCell(n);
      }, true);
    }
    return c;
  }
  ui.adoptChart = adoptChart;

  function pickTool(id) {
    /* The selected pane, not the workspace's own chart. */
    const c = armChart(targetChart() || ui.chart);
    const tool = TOOL_BY_ID[id];
    if (!tool) return;
    if (tool.mode) {
      const [what, value] = tool.mode.split(":");
      if (what === "crosshair") c.setCrosshair(value);
      c.setTool("cursor");
    } else {
      if (id !== "cursor" && id !== "eraser" && c.crosshair === "dot") c.setCrosshair("cross");
      c.setTool(id);
    }
    ui.lastOfGroup[tool.group] = id;
    write(LS_GROUP, JSON.stringify(ui.lastOfGroup));
    const groupBtn = document.querySelector('.tvr-group[data-group="' + tool.group + '"] .tvr-btn');
    if (groupBtn) {
      groupBtn.dataset.tool = id;
      // Keep the group's name on the button. It is invisible on a desktop
      // and it is what makes the mobile tool sheet readable, so rewriting
      // innerHTML with the icon alone silently emptied the sheet's labels
      // as soon as the trader picked anything.
      const group = GROUPS.find((g) => g.id === tool.group);
      groupBtn.innerHTML = svg(I[tool.icon]) +
        '<span class="tvr-name">' + esc(group ? nameOf("grp", group) : nameOf("tool", tool)) + "</span>";
      groupBtn.title = nameOf("tool", tool) + (tool.key ? " (" + tool.key.toUpperCase() + ")" : "");
      groupBtn.setAttribute("aria-label", nameOf("tool", tool));
    }
    /* One armed pane at a time. Leaving a tool on a chart the trader
       has since clicked away from is how a stray line appears on the
       chart nobody was looking at. */
    stageCharts().forEach((other) => {
      if (other !== c && other.tool && other.tool !== "cursor") other.setTool("cursor");
    });
    closeFlyout();
    // Choosing a tool is the end of the errand the sheet was opened for.
    toggleTools(false);
    markTool();
  }

  /** Every chart on the stage, the workspace's own included. */
  function stageCharts() {
    const out = ui.chart ? [ui.chart] : [];
    document.querySelectorAll("[data-cell-cv]").forEach((cv) => {
      if (cv._splitChart) out.push(cv._splitChart);
    });
    return out;
  }

  function closeFlyout() {
    const fly = $("tv-flyout");
    if (!fly) return;
    fly.hidden = true;
    fly.classList.remove("in");
    document.querySelectorAll(".tvr-more").forEach((b) => b.setAttribute("aria-expanded", "false"));
  }

  function openFlyout(groupId, anchor) {
    const fly = $("tv-flyout");
    const group = GROUPS.find((g) => g.id === groupId);
    if (!fly || !group) return;
    fly.innerHTML = `<div class="tvf-head">${esc(nameOf("grp", group))}</div>` +
      group.tools.map((t) => `<button type="button" class="tvf-row${(targetChart() || ui.chart).tool === t.id ? " on" : ""}" data-tool="${t.id}">
        ${svg(I[t.icon])}<span>${esc(nameOf("tool", t))}</span>${t.key ? `<kbd>${esc(t.key.toUpperCase())}</kbd>` : ""}</button>`).join("");
    fly.hidden = false;
    const r = anchor.getBoundingClientRect();
    const box = document.querySelector(".tv-body").getBoundingClientRect();

    /* Place it against the button that opened it, on both axes.

       Only `top` used to be set; the inline edge came from the
       stylesheet as "just past the rail". On a desktop that is right -
       the rail is a column down one side, so every flyout belongs in
       the same place. On a phone the rail is a sheet across the bottom
       and the rail width is 0, so every tool's menu opened hard against
       the left edge of the screen, nowhere near the tool. */
    const narrow = window.matchMedia("(max-width: 760px)").matches;
    if (narrow) {
      /* Above the button, because below it is the sheet the button
         lives in and, under that, the thumb. Clamped so a group at
         either end of the row does not push the menu off the screen. */
      const w = fly.offsetWidth || 180;
      /* Measured from the inline start edge, not from the left, so this
         is the same code in Persian and Arabic. The stylesheet already
         positions the flyout with inset-inline-start; writing `left`
         here would fight it in RTL and the menu would land on the
         opposite side of the screen from its button. */
      const rtl = document.documentElement.dir === "rtl";
      const mid = rtl ? (box.right - r.right + r.width / 2) : (r.left - box.left + r.width / 2);
      const start = Math.max(6, Math.min(mid - w / 2, box.width - w - 6));
      const above = r.top - box.top - fly.offsetHeight - 8;
      fly.style.insetInlineStart = start + "px";
      fly.style.top = Math.max(6, above) + "px";
    } else {
      fly.style.insetInlineStart = "";
      fly.style.top = Math.max(4, Math.min(r.top - box.top, box.height - fly.offsetHeight - 8)) + "px";
    }
    anchor.setAttribute("aria-expanded", "true");
    requestAnimationFrame(() => fly.classList.add("in"));
  }

  /* =============================================================== dock == */

  function objectName(d) {
    if (d.name) return d.name;
    const tool = TOOL_BY_ID[d.kind];
    return tool ? nameOf("tool", tool) : d.kind;
  }

  /** The tool group a drawing belongs to - "Lines", "Fibonacci", … */
  function groupOf(kind) {
    for (const g of GROUPS) {
      if (g.tools.some((t) => t.id === kind)) return g;
    }
    return null;
  }

  function renderObjects() {
    const host = $("tvd-objects");
    if (!host) return;
    /* The selected pane, not the pane the trader came in on.
       Reported: "on the other charts, drawing something does not show
       up in the side panel." It did not, because this list only ever
       read the workspace's own chart, so a shape drawn on a companion
       went into a list nothing was displaying. */
    const c = targetChart() || ui.chart;
    if (!c || !c.drawings) { host.innerHTML = ""; return; }
    const all = c.drawings.slice().reverse();
    const anyHidden = c.drawings.some((d) => d.visible === false);
    const anyLocked = c.drawings.some((d) => d.locked);

    /* Searchable, and grouped by what the thing IS.
     *
     * The list was a flat stack of every drawing on the chart in the
     * order they were made, each labelled with its tool's name. A
     * worked-up chart carries thirty of them, so it read as eleven
     * rows called "Trend line" followed by six called "Horizontal
     * line" - thirty rows in which the only distinguishing mark was
     * a 10px colour swatch, in a 290px column that shows eight rows
     * at a time. Finding one meant scrolling and guessing.
     *
     * Two changes, and neither invents any information. The filter
     * matches the name a trader may have typed onto an object as
     * well as its kind, which is what makes naming an object worth
     * doing at all. And the headings say how many of each there are,
     * so "which of my eleven trend lines" at least starts from
     * eleven being a visible fact. */
    const q = String(ui.objQuery || "").trim().toLowerCase();
    const items = q
      ? all.filter((d) => {
          const g = groupOf(d.kind);
          return (objectName(d) + " " + d.kind + " " + (g ? nameOf("grp", g) : ""))
            .toLowerCase().includes(q);
        })
      : all;

    const row = (d) => `
        <li class="tvd-item${c.selected === d ? " on" : ""}${d.visible === false ? " off" : ""}" data-obj="${d.id}">
          <button type="button" class="tvd-pick" data-obj-pick="${d.id}">
            <span class="tvd-swatch" style="background:${esc(d.color || "#e8c07a")}"></span>
            <span class="tvd-name">${esc(objectName(d))}</span>
          </button>
          <button type="button" class="tv-icon tiny" data-obj-vis="${d.id}" aria-pressed="${d.visible !== false}"
            title="${esc(tt("chart.visibility", "Show / hide"))}">${svg(d.visible === false ? I.eyeOff : I.eye)}</button>
          <button type="button" class="tv-icon tiny" data-obj-lock="${d.id}" aria-pressed="${Boolean(d.locked)}"
            title="${esc(tt("chart.lock", "Lock"))}">${svg(d.locked ? I.lock : I.unlock)}</button>
          <button type="button" class="tv-icon tiny danger" data-obj-del="${d.id}"
            title="${esc(tt("common.delete", "Delete"))}">${svg(I.trash)}</button>
        </li>`;

    /* Grouped in the order the toolbar lists the groups, so the panel
       and the rail agree about what sort of thing a thing is. */
    const seen = new Map();
    for (const d of items) {
      const g = groupOf(d.kind);
      const key = g ? g.id : "other";
      if (!seen.has(key)) seen.set(key, { label: g ? nameOf("grp", g) : tt("chart.other", "Other"), rows: [] });
      seen.get(key).rows.push(d);
    }
    const body = items.length
      ? [...seen.values()].map((sec) => `<div class="tvd-sec">${esc(sec.label)}
          <span class="tvd-sec-n">${sec.rows.length}</span></div>
        <ul class="tvd-list">${sec.rows.map(row).join("")}</ul>`).join("")
      : `<p class="tvd-empty">${esc(all.length
          ? tt("chart.no_match", "Nothing matches that.")
          : tt("chart.no_objects", "Nothing drawn yet. Pick a tool from the toolbar."))}</p>`;

    host.innerHTML = `
      ${all.length > 5 ? `<div class="tvm-search dsk-search sm tvd-find">${svg(I.search)}
        <input class="dsk-search-i" type="search" id="tvd-obj-q" value="${esc(ui.objQuery || "")}"
               placeholder="${esc(tt("chart.search_objects", "Search objects"))}" />
      </div>` : ""}
      <div class="tvd-bulk">
        <button type="button" class="tv-chip" data-bulk="${anyHidden ? "show" : "hide"}">
          ${svg(anyHidden ? I.eye : I.eyeOff)}<span>${esc(anyHidden ? tt("chart.show_all", "Show all") : tt("chart.hide_all", "Hide all"))}</span></button>
        <button type="button" class="tv-chip" data-bulk="${anyLocked ? "unlock" : "lock"}">
          ${svg(anyLocked ? I.unlock : I.lock)}<span>${esc(anyLocked ? tt("chart.unlock_all", "Unlock all") : tt("chart.lock_all", "Lock all"))}</span></button>
        <button type="button" class="tv-chip danger" data-bulk="delete">${svg(I.trash)}<span>${esc(tt("chart.delete_all", "Delete all"))}</span></button>
      </div>
      ${body}`;
  }

  /**
   * One slider row, with the number it is setting beside it.
   *
   * A bare <input type="range"> states its value nowhere. "Thickness"
   * and a dot on a track is a control you adjust by trial: there is no
   * way to see that the line is at 2.5 rather than 3, and no way to
   * come back later and read what was chosen. The output element says
   * it, and --fill colours the part of the track below the thumb so
   * the position reads without arithmetic.
   */
  function range(o) {
    const min = Number(o.min), max = Number(o.max);
    const value = Math.max(min, Math.min(max, Number(o.value)));
    const fill = max > min ? ((value - min) / (max - min)) * 100 : 0;
    return `<label class="tvo-row"><span>${esc(o.label)}</span>
      <span class="tvo-range">
        <input type="range" min="${esc(String(min))}" max="${esc(String(max))}"
               step="${esc(String(o.step))}" ${o.attr}
               style="--fill:${fill.toFixed(1)}%" value="${esc(String(value))}" />
        <output>${esc(rangeText(value, o))}</output>
      </span></label>`;
  }

  /** What a slider's number reads as. Opacity is a percentage; the
      rest are the number itself, to as many places as its step has. */
  function rangeText(value, o) {
    if (o.pct) return Math.round(Number(value) * 100) + "%";
    const dp = o.dp === undefined ? 1 : o.dp;
    return Number(value).toFixed(dp) + (o.unit || "");
  }

  /**
   * Keep a slider's readout and its filled track in step with it.
   *
   * Bound to "input" rather than rebuilt from renderProps(): redrawing
   * the whole panel on every pixel of a drag destroys the element
   * being dragged, and the drag stops dead at the first move.
   */
  function syncRange(el) {
    if (!el || el.type !== "range") return;
    const min = Number(el.min), max = Number(el.max), value = Number(el.value);
    const fill = max > min ? ((value - min) / (max - min)) * 100 : 0;
    el.style.setProperty("--fill", fill.toFixed(1) + "%");
    const out = el.parentElement && el.parentElement.querySelector("output");
    if (!out) return;
    const prop = el.getAttribute("data-prop") || el.getAttribute("data-prop-num") || "";
    out.textContent = prop === "opacity"
      ? Math.round(value * 100) + "%"
      : (prop === "fontSize" ? value.toFixed(0) + "px" : value.toFixed(1));
  }

  const FIELD = {
    color: (d) => `<label class="tvo-row"><span>${esc(tt("chart.color", "Colour"))}</span>
      <input type="color" data-prop="color" value="${esc(/^#[0-9a-f]{6}$/i.test(d.color || "") ? d.color : "#e8c07a")}" /></label>`,
    width: (d) => range({
      label: tt("chart.thickness", "Thickness"), attr: 'data-prop="width"',
      min: 1, max: 6, step: 0.5, value: Number(d.width || 1.4), dp: 1,
    }),
    style: (d) => `<div class="tvo-row"><span>${esc(tt("chart.line_style", "Line style"))}</span>
      <span class="tvo-choice">${["solid", "dashed", "dotted"].map((s) =>
        `<button type="button" data-prop-style="${s}" class="${(d.style || "solid") === s ? "on" : ""}">${esc(tt("chart.style_" + s, s))}</button>`).join("")}</span></div>`,
    opacity: (d) => range({
      label: tt("chart.opacity", "Opacity"), attr: 'data-prop="opacity"',
      min: 0.1, max: 1, step: 0.05, value: d.opacity === undefined ? 1 : Number(d.opacity),
      pct: true,
    }),
    fill: (d) => `<label class="tvo-row"><span>${esc(tt("chart.fill", "Background fill"))}</span>
      <input type="checkbox" data-prop-bool="fill" ${d.fill !== false ? "checked" : ""} /></label>`,
    showPrice: (d) => `<label class="tvo-row"><span>${esc(tt("chart.show_price", "Show the price"))}</span>
      <input type="checkbox" data-prop-bool="showPrice" ${d.showPrice === false ? "" : "checked"} /></label>`,
    extend: (d) => `<div class="tvo-row"><span>${esc(tt("chart.extend", "Extend"))}</span>
      <span class="tvo-choice">
        <button type="button" data-prop-toggle="extendL" class="${d.extendL ? "on" : ""}">${esc(tt("chart.left", "Left"))}</button>
        <button type="button" data-prop-toggle="extendR" class="${d.extendR ? "on" : ""}">${esc(tt("chart.right", "Right"))}</button>
      </span></div>`,
    text: (d) => `<label class="tvo-row"><span>${esc(tt("chart.text", "Text"))}</span>
      <input class="ctrl" data-prop="text" value="${esc(d.text || "")}" /></label>`,
    font: (d) => range({
      label: tt("chart.font_size", "Font size"), attr: 'data-prop-num="fontSize"',
      min: 9, max: 28, step: 1, value: Number(d.fontSize || 13), dp: 0, unit: "px",
    }) + `<label class="tvo-row"><span>${esc(tt("chart.bold", "Bold"))}</span>
      <input type="checkbox" data-prop-bool="bold" ${d.bold ? "checked" : ""} /></label>`,
    rr: (d) => `<label class="tvo-row"><span>${esc(tt("chart.reward", "Reward multiple"))}</span>
      <input type="number" step="0.1" min="0.1" data-prop-num="rr" value="${esc(d.rr || 2)}" /></label>`,

    /* A position is three prices and the numbers that fall out of them.
       They are typed here to the tick, because a stop placed by dragging is
       a stop placed to the nearest pixel. */
    position: (d) => {
      const c = ui.chart;
      const long = d.kind === "long";
      const entry = Number(d.a && d.a.p) || 0;
      const stop = Number(d.b && d.b.p) || 0;
      const target = d.c && Number.isFinite(d.c.p)
        ? Number(d.c.p)
        : (long ? entry + Math.abs(entry - stop) * (d.rr || 2) : entry - Math.abs(entry - stop) * (d.rr || 2));
      const risk = Math.abs(entry - stop);
      const reward = Math.abs(target - entry);
      const dp = priceDp();
      const step = (1 / Math.pow(10, dp)).toFixed(dp);
      const row = (key, label, value) => `<label class="tvo-row"><span>${esc(label)}</span>
        <input type="number" step="${esc(step)}" data-price="${key}" value="${esc(Number(value).toFixed(dp))}" /></label>`;
      return `<div class="tvo-sec">${esc(tt("chart.position", "Position"))}</div>
        ${row("a", tt("chart.entry", "Entry"), entry)}
        ${row("b", tt("chart.stop", "Stop loss"), stop)}
        ${row("c", tt("chart.target", "Take profit"), target)}
        <div id="tvo-derived">${positionSums(d)}</div>
        <p class="tvo-note">${esc(tt("chart.position_note", "These are the numbers of the drawing, not a forecast."))}</p>`;
    },
    levels: (d) => {
      const chart = ui.chart;
      const levels = chart.fibLevels(d);
      return `<div class="tvo-sec">${esc(tt("chart.levels", "Levels"))}</div>
        <div class="tvo-levels">${levels.map((l, i) => `<label class="tvo-level">
          <input type="checkbox" data-level-vis="${i}" checked />
          <span class="mono">${esc(l.label)}</span>
          <input type="color" data-level-color="${i}" value="${esc(/^#[0-9a-f]{6}$/i.test(l.color) ? l.color : "#7c6cff")}" />
        </label>`).join("")}</div>
        <div class="tvo-row"><span>${esc(tt("chart.custom_level", "Add a level"))}</span>
          <span class="tvo-add"><input type="number" step="0.001" id="tvo-newlevel" placeholder="1.414" />
          <button type="button" class="tv-chip" id="tvo-addlevel">${svg(I.plus)}</button></span></div>`;
    },
    /* A volume profile's own settings.
     *
     * Row count and the value-area share are the two that change what
     * the drawing SAYS; the rest change where it sits. They are in
     * that order for that reason.
     */
    profile: (d) => {
      /* Total or up/down. "Delta" was a third answer here and it is
         gone with the delta profile itself. */
      const mode = d.vpVolume === "total" || d.vpSplit === false ? "total" : "updown";
      const byTicks = d.vpLayout === "ticks";
      const pick = (prop, value, label) => `<button type="button"
        data-prop-set="${prop}" data-prop-value="${esc(value)}"
        class="${(prop === "vpVolume" ? mode : (byTicks ? "ticks" : "rows")) === value ? "on" : ""}"
        >${esc(label)}</button>`;
      return `<div class="tvo-row"><span>${esc(tt("chart.vp_volume", "Volume shown as"))}</span>
        <span class="tvo-choice">
          ${pick("vpVolume", "total", tt("chart.vp_v_total", "Total"))}
          ${pick("vpVolume", "updown", tt("chart.vp_v_updown", "Up/Down"))}
        </span></div>
      <div class="tvo-row"><span>${esc(tt("chart.vp_layout", "Rows set by"))}</span>
        <span class="tvo-choice">
          ${pick("vpLayout", "rows", tt("chart.vp_l_rows", "Row count"))}
          ${pick("vpLayout", "ticks", tt("chart.vp_l_ticks", "Price per row"))}
        </span></div>`
      + (byTicks
        /* Price per row, not row count: the rows mean the same thing
           whatever the drawn range happens to be, which is what makes
           a point of control reproducible from one day to the next. */
        ? `<label class="tvo-row"><span>${esc(tt("chart.vp_ticks", "Price per row"))}</span>
            <input type="number" step="0.00001" min="0" data-prop-num="vpTicks"
              value="${esc(d.vpTicks || "")}" /></label>`
        : range({
          label: tt("chart.vp_rows", "Rows"), attr: 'data-prop-num="vpRows"',
          min: 8, max: 200, step: 1, value: Number(d.vpRows || 24), dp: 0,
        }))
      + range({
        label: tt("chart.vp_va", "Value area"), attr: 'data-prop-num="vpValueArea"',
        min: 50, max: 95, step: 1, value: Number(d.vpValueArea || 70), dp: 0, unit: "%",
      })
      + range({
        /* A share of the span the profile was drawn over, which is also
           what the grip on the chart sets - the slider and the drag are
           the same edit, and neither can disagree with the other. */
        label: tt("chart.vp_width", "Histogram width"), attr: 'data-prop-num="vpWidth"',
        min: 5, max: 100, step: 1, value: Number(d.vpWidth || 40), dp: 0, unit: "%",
      })
      + `<div class="tvo-row"><span>${esc(tt("chart.vp_side", "Grows from"))}</span>
        <span class="tvo-choice">
          <button type="button" data-prop-off="vpRight" class="${d.vpRight ? "" : "on"}">${esc(tt("chart.left", "Left"))}</button>
          <button type="button" data-prop-on="vpRight" class="${d.vpRight ? "on" : ""}">${esc(tt("chart.right", "Right"))}</button>
        </span></div>
      <label class="tvo-row"><span>${esc(tt("chart.vp_line", "Keep the line you drew"))}</span>
        <input type="checkbox" data-prop-bool="vpLine" ${d.vpLine === false ? "" : "checked"} /></label>
      <label class="tvo-row"><span>${esc(tt("chart.vp_extend", "Keep following new bars"))}</span>
        <input type="checkbox" data-prop-bool="vpExtend" ${d.vpExtend ? "checked" : ""} /></label>
      <label class="tvo-row"><span>${esc(tt("chart.vp_fit", "Height follows the bars"))}</span>
        <input type="checkbox" data-prop-bool="vpFit" ${d.vpFit === false ? "" : "checked"} /></label>
      <label class="tvo-row"><span>${esc(tt("chart.vp_devpoc", "Developing point of control"))}</span>
        <input type="checkbox" data-prop-bool="vpDevPoc" ${d.vpDevPoc ? "checked" : ""} /></label>
      <label class="tvo-row"><span>${esc(tt("chart.vp_devva", "Developing value area"))}</span>
        <input type="checkbox" data-prop-bool="vpDevVa" ${d.vpDevVa ? "checked" : ""} /></label>
      <label class="tvo-row"><span>${esc(tt("chart.vp_box", "Shade behind the rows"))}</span>
        <input type="checkbox" data-prop-bool="vpBox" ${d.vpBox ? "checked" : ""} /></label>
      <label class="tvo-row"><span>${esc(tt("chart.vp_poc", "Point of control"))}</span>
        <input type="checkbox" data-prop-bool="vpPoc" ${d.vpPoc === false ? "" : "checked"} /></label>
      <label class="tvo-row"><span>${esc(tt("chart.vp_vaband", "Value area high and low"))}</span>
        <input type="checkbox" data-prop-bool="vpVa" ${d.vpVa === false ? "" : "checked"} /></label>
      <label class="tvo-row"><span>${esc(tt("chart.vp_labels", "Price labels"))}</span>
        <input type="checkbox" data-prop-bool="vpLabels" ${d.vpLabels === false ? "" : "checked"} /></label>
      <p class="tvo-note">${esc(tt("chart.vp_note",
        "Each bar's volume is spread over the prices it traded through. Without tick data that is an estimate, not a tape."))}</p>`;
    },

    coords: (d) => {
      /* The chart's own precision, not five places. A gold level read
         2447.44681 here while every other price on the desk - the
         axis, the ticket, the tape - said 2447.45, and the three
         extra digits were the chart's floating-point position rather
         than anything the broker quotes. The step follows it, so the
         arrow keys move a digit that is actually shown. */
      const dp = priceDp();
      const step = (1 / Math.pow(10, dp)).toFixed(dp);
      const rows = ["a", "b", "c", "d", "e"].filter((k) => d[k]).map((k) => `
        <label class="tvo-coord"><span class="mono">${k.toUpperCase()}</span>
          <input type="number" step="${esc(step)}" data-coord="${k}" value="${esc(Number(d[k].p).toFixed(dp))}" /></label>`).join("");
      return rows ? `<div class="tvo-sec">${esc(tt("chart.coordinates", "Coordinates"))}</div><div class="tvo-coords">${rows}</div>` : "";
    },
  };

  /** The figures that fall out of a position's three prices. */
  function positionSums(d) {
    const c = ui.chart;
    const long = d.kind === "long";
    const entry = Number(d.a && d.a.p) || 0;
    const stop = Number(d.b && d.b.p) || 0;
    const target = d.c && Number.isFinite(d.c.p)
      ? Number(d.c.p)
      : (long ? entry + Math.abs(entry - stop) * (d.rr || 2) : entry - Math.abs(entry - stop) * (d.rr || 2));
    const risk = Math.abs(entry - stop);
    const reward = Math.abs(target - entry);
    // A stop on the wrong side of the entry is a drawing mistake, and it is
    // better to say so than to print a confident ratio for it.
    const wrong = long ? (stop > entry || target < entry) : (stop < entry || target > entry);
    return `<div class="tvo-row"><span>${esc(tt("chart.ratio", "Risk / reward"))}</span>
        <b class="mono">${risk ? (reward / risk).toFixed(2) : "-"} R</b></div>
      <div class="tvo-row"><span>${esc(tt("chart.risk", "Risk"))}</span>
        <b class="mono down">${c.fmtPrice(risk)}${entry ? "  " + ((risk / entry) * 100).toFixed(2) + "%" : ""}</b></div>
      <div class="tvo-row"><span>${esc(tt("chart.rewardv", "Reward"))}</span>
        <b class="mono up">${c.fmtPrice(reward)}${entry ? "  " + ((reward / entry) * 100).toFixed(2) + "%" : ""}</b></div>
      ${wrong ? `<p class="tvo-warn">${esc(tt("chart.position_side",
        "The stop or the target is on the wrong side of the entry for this direction."))}</p>` : ""}`;
  }

  /* ====================================================== style bar ====== *
   * Colour was always editable - buried in a dock that only ever opened on
   * a double-click, which is a gesture nobody guesses. A selected shape now
   * puts its own controls on the chart: the colours people actually reach
   * for, a thickness, the price tag, and the way into everything else.
   */

  // Eight colours that read on both themes, rather than a wheel. Picking a
  // colour is a decision between "the red one" and "the blue one"; a wheel
  // makes it a decision about saturation.
  const SWATCHES = [
    "#e8c07a", "#7c6cff", "#36a3ff", "#2fbf71",
    "#ef5350", "#ff9f43", "#e6edf3", "#8a8f98",
  ];

  /** Kinds that sit at a price and can therefore print one. */
  function pricey(kind) {
    return /^(hline|hray|priceline|crossline|trend|ray|extended|arrow)$/.test(String(kind || ""));
  }

  function styleBarHtml(d) {
    const cur = /^#[0-9a-f]{6}$/i.test(d.color || "") ? String(d.color).toLowerCase() : "";
    const width = Number(d.width || 1.4);
    const dots = SWATCHES.map((c) => `<button type="button" class="tvs-dot${cur === c ? " on" : ""}"
      data-swatch="${c}" style="--c:${c}" title="${esc(c)}" aria-label="${esc(c)}"></button>`).join("");
    const widths = [1, 1.5, 2.5, 4].map((w) => `<button type="button" class="tvs-w${Math.abs(width - w) < 0.26 ? " on" : ""}"
      data-swidth="${w}" title="${esc(tt("chart.thickness", "Thickness"))} ${w}"><i style="--h:${w}px"></i></button>`).join("");
    return `<span class="tvs-grab" data-style-grab role="presentation"
        title="${esc(tt("chart.style_move", "Drag to move"))}"></span>
      <span class="tvs-kind">${esc(nameOf("tool", TOOL_BY_ID[d.kind]) || d.kind)}</span>
      <span class="tvs-div"></span>
      ${dots}
      <label class="tvs-dot tvs-custom" title="${esc(tt("chart.color_custom", "Custom colour"))}">
        <input type="color" data-style-color value="${esc(cur || "#e8c07a")}" />
      </label>
      <span class="tvs-div"></span>
      ${widths}
      ${pricey(d.kind) ? `<span class="tvs-div"></span>
        <button type="button" class="tvs-btn${d.showPrice === false ? "" : " on"}" data-style-price
          title="${esc(tt("chart.show_price", "Show the price"))}">1.2345</button>` : ""}
      <span class="tvs-div"></span>
      <button type="button" class="tvs-btn" data-style-more title="${esc(tt("chart.properties", "Properties"))}">${svg(I.settings || I.more)}</button>
      <button type="button" class="tvs-btn danger" data-style-del title="${esc(tt("common.delete", "Delete"))}">${svg(I.trash)}</button>`;
  }

  /** Show the bar for the current selection, hide it when there is none. */
  function paintStyleBar() {
    const bar = $("tv-style");
    if (!bar) return;
    /* The editor belongs to whichever chart has a selection.
     *
     * Reported: "on a chart I reached through the arrangement, drawing
     * something does not bring up the floating editor." The bar lives
     * inside the main cell's chart box and only ever looked at the
     * main chart, so a shape drawn on a companion had no editor at
     * all. It now follows the selected pane - both which drawing it
     * describes and which box it floats over, so it appears on the
     * chart being drawn on rather than across the stage from it. */
    const c = targetChart() || ui.chart;
    const d = c && c.selected;
    const box = d && c.canvas && c.canvas.parentElement;
    if (box && bar.parentElement !== box) box.appendChild(bar);
    if (!d) {
      bar.hidden = true;
      bar.innerHTML = "";
      return;
    }
    // Keep the open colour picker alive: re-rendering the bar while the
    // native dialog is up closes it, and the user is mid-choice.
    const active = document.activeElement;
    if (active && active.matches && active.matches("[data-style-color]") && bar.contains(active)) return;
    bar.hidden = false;
    bar.innerHTML = styleBarHtml(d);
    placeStyleBar();
  }

  /**
   * Put the floating editor where the trader last dragged it.
   *
   * Nothing is written when it has not been moved: the stylesheet's
   * own placement - pinned near the top of the chart box - is the
   * default, and overriding it with the same numbers would stop it
   * responding to a change of box size. The position is kept per
   * session rather than stored, because it is answering "get out of
   * the way of THIS drawing", not a preference.
   */
  function placeStyleBar() {
    const bar = $("tv-style");
    if (!bar || bar.hidden) return;
    const at = ui.stylePos;
    if (!at) { bar.style.left = ""; bar.style.top = ""; bar.style.insetInlineStart = ""; return; }
    const box = bar.parentElement;
    if (box) {
      /* Clamped again on every paint: the bar changes width with the
         drawing it describes - a profile's editor is wider than a
         line's - and the pane changes size with the arrangement, so a
         position that was inside the box when it was dragged can be
         outside it by the time it is next shown. */
      at.x = Math.max(4, Math.min(at.x, Math.max(4, box.clientWidth - bar.offsetWidth - 4)));
      at.y = Math.max(4, Math.min(at.y, Math.max(4, box.clientHeight - bar.offsetHeight - 4)));
    }
    /* `left`, not `inset-inline-start`: the number was measured from
       the box's left edge with getBoundingClientRect, which does not
       mirror in a right-to-left page. Writing it to the logical
       property would put the bar on the opposite side in Persian. */
    bar.style.insetInlineStart = "auto";
    bar.style.left = at.x + "px";
    bar.style.top = at.y + "px";
  }

  /**
   * How many decimals a price is written with here.
   *
   * Read from the chart engine rather than restated, so the panel and
   * the axis beside it cannot disagree - which they did, at five
   * places against two.
   */
  function priceDp() {
    try {
      /* The live chart's own count first. It is no longer a flat two
         for every instrument - EURUSD gets four and gold keeps two -
         so reading the class constant here would put a gold-shaped
         number in the panel beside a four-decimal axis. */
      const chart = ui && ui.chart;
      if (chart && typeof chart.priceDp === "function") {
        const live = Number(chart.priceDp());
        if (Number.isFinite(live) && live >= 0 && live <= 8) return live;
      }
      const dp = Number(global.CandleChart && global.CandleChart.PRICE_DP);
      if (Number.isFinite(dp) && dp >= 0 && dp <= 8) return dp;
    } catch (_) { /* no engine in scope */ }
    return 2;
  }

  /** Which properties a kind actually has. Nothing irrelevant is shown. */
  function fieldsFor(kind) {
    const base = ["color", "width", "style", "opacity"];
    if (/^(text|note|label|pricelabel|flag|emoji|callout)$/.test(kind)) {
      return ["color", "text", "font", "opacity"];
    }
    // "vprofile", and the five legacy kinds a chart saved before the
    // rewrite may still be holding when its panel is opened.
    if (/^vp/.test(kind)) return ["color", "width", "opacity", "profile"];
    if (/^fib/.test(kind)) return base.concat(["fill", "levels"]);
    if (/^(long|short)$/.test(kind)) return ["position", "color", "width", "opacity"];
    if (/^(rect|circle|ellipse|triangle|polygon|rotrect|channel|flatchannel|disjoint|parallel|gannbox|gannsquare|daterange|pricerange|pitchfork|schiff|modschiff)$/.test(kind)) {
      return base.concat(["fill"]);
    }
    if (/^(trend|ray|extended|infoline)$/.test(kind)) {
      return base.concat(pricey(kind) ? ["extend", "showPrice"] : ["extend"]);
    }
    return pricey(kind) ? base.concat(["showPrice"]) : base;
  }

  /**
   * The kind of thing this is, under its name.
   *
   * Only when it says something the name does not. An unrenamed
   * drawing takes its kind as its name, so the panel opened with
   * "Trend line" written twice, one line apart, in two type sizes -
   * which reads as a rendering fault rather than as a caption.
   */
  function kindCaption(d) {
    const kind = nameOf("tool", TOOL_BY_ID[d.kind]) || d.kind;
    if (String(objectName(d)).trim() === String(kind).trim()) return "";
    return `<p class="tvo-kind">${esc(kind)}</p>`;
  }

  /* ============================================================ replay ==
   *
   * Manual backtesting, asked for in these words: pick from when to
   * when, go into replay mode, replay the chart, and practise a
   * manual backtest in your own style - with a way out of it.
   *
   * The panel is a mode switch and not a page: before a replay it is
   * two dates and a button; during one it is a transport. Showing
   * both at once would mean the date fields sit there through the
   * whole session looking editable while changing nothing, which is
   * how a control teaches somebody that it is broken.
   *
   * The clip itself belongs to the chart engine (see startReplay),
   * so what is here is only the driving.
   */
  const replayUI = { timer: 0, speed: 1 };

  /** The first and last day the chart actually holds. */
  function replayBounds() {
    const c = ui.chart;
    const all = (c && (c._all || c.bars)) || [];
    if (!all.length) return { min: "", max: "" };
    const day = (b) => String((b.time || b.ts || "")).slice(0, 10);
    return { min: day(all[0]), max: day(all[all.length - 1]) };
  }

  /* The panel transport's button builder is gone with the panel
     transport: every key on the strip is built by replayBarHtml's
     own `key()`, which gives it .tvr-key rather than the .tvr-btn
     the drawing rail also uses. */

  /**
   * One replay transport, for every chart on the stage.
   *
   * Reported: the replay in the chart opened from the list and the
   * replay in a chart of an arrangement look nothing alike, the
   * progress bar cannot be dragged, and it has no trail behind it.
   * They were two transports written at different times - one for a
   * 250px panel, one for a footer strip - and they drifted exactly as
   * far apart as that sounds.
   *
   * This builds both. The caller supplies the numbers and the data
   * attributes its own delegate listens for; everything a trader sees
   * is decided here, once, so the two cannot disagree again. The
   * scrubber is a real range input lying over its own trail, so the
   * bar can be dragged from anywhere along it and the played part is
   * visible behind the thumb.
   */
  /* The desk has one date picker and it is not the browser's: the
     native control cannot be styled, reads in the machine's locale
     rather than the desk's, and renders as a different thing on
     every platform. AurionWhen.dateField gives a hidden <input> plus
     a button, and choosing in its popover fires a bubbling "input"
     on that hidden field - so the delegates below listen for exactly
     what they would have listened for anyway. */
  /* The speeds the chip cycles through. 0.5x is for reading one
     candle at a time; 8x is for getting back to where something
     happened. */
  const REPLAY_SPEEDS = [0.5, 1, 2, 4, 8];

  function dateCell(o, day) {
    const label = tt("chart.replay_date", "Jump to a date");
    const when = typeof AurionWhen !== "undefined" ? AurionWhen : null;
    if (!when || !when.dateField) return "";
    return `<span class="tvr-date" ${o.dateAttr || ""} title="${esc(label)}">${when.dateField({
      id: o.dateId || "tvr-date",
      value: day,
      min: o.min || "",
      max: o.max || "",
      label,
    })}</span>`;
  }

  /**
   * The transport, rebuilt.
   *
   * Reported: "the replay player is in a very bad way - knock it down
   * and build it again, better and more modern." So this is not the
   * old strip with another control bolted on. What a trader does in a
   * replay is: run it, stop it, nudge it a bar, and go somewhere.
   * Those are the four things, in that order of size.
   *
   *   - one round primary key in the middle of the left group for
   *     play and pause, with the two step keys either side of it and
   *     rewind outside them, so the thing pressed most often is the
   *     biggest target on the bar;
   *   - a scrubber that fills the row: a trail, the part already
   *     played, a tick at each end and a real range input over all of
   *     it, so it can be grabbed anywhere and dragged with a thumb;
   *   - the clock and the bar count read as one block under the
   *     scrubber's right end rather than as two loose numbers;
   *   - speed as a single cycling chip instead of five buttons
   *     competing with the transport - the five are still there, one
   *     press apart, and the chip says which one is on;
   *   - the date behind a calendar key, open on demand;
   *   - exit as a plain icon on the far end, where a close always is.
   *
   * Both callers render through this one builder, so the workspace
   * chart's transport and a companion's cannot drift apart again.
   */
  /**
   * The replay transport, rebuilt.
   *
   * What a transport has to do, in the order a trader needs it:
   *
   *   1. SAY THIS IS NOT THE LIVE MARKET. That is the whole hazard of
   *      replay, and the old strip said it only by tinting the play
   *      button red - which is exactly the thing you cannot see while
   *      it is playing, because then it is a pause button. There is a
   *      standing badge now, and it pulses while the tape runs.
   *   2. Move: rewind, step back, play, step forward. One fixed
   *      left-to-right order in every language, because that cluster
   *      is read as a picture, not as words.
   *   3. Say WHERE you are, in the three registers that answer
   *      different questions: the bar's own clock, how many bars in of
   *      how many, and how many are left. The old strip gave a clock
   *      and a count, and no sense of how much window remained.
   *   4. Let you go somewhere exactly: drag the scrubber - which now
   *      carries a bubble showing the time under the thumb, so you can
   *      aim before you let go - or pick a date.
   *   5. Get out, and make that the last thing on the row rather than
   *      something to hunt for.
   *
   * Still one row, because this is a footer under a chart and the
   * chart is what is being looked at. What changed is the grouping and
   * the order: badge and transport pinned to the start, the scrubber
   * taking all the slack, then the readout, the speed, the date and
   * the exit - which is also the order they drop in as it narrows.
   */
  function replayBarHtml(o) {
    o = o || {};
    const total = Math.max(1, Number(o.total) || 1);
    const at = Math.max(0, Math.min(total - 1, Number(o.at) || 0));
    const pct = total > 1 ? (at / (total - 1)) * 100 : 100;
    const speed = Number(o.speed) || 1;
    const playing = Boolean(o.playing);
    const attr = typeof o.attr === "function" ? o.attr : (() => "");
    const key = (cmd, label, path, cls) =>
      `<button type="button" class="tvr-key${cls ? " " + cls : ""}" ${attr(cmd)}
         title="${esc(label)}" aria-label="${esc(label)}">${svg(path)}</button>`;

    const stamp = String(o.time || "").replace("T", " ");
    const clock = stamp.slice(11, 16) || "--:--";
    const day = String(o.time || "").slice(0, 10);
    /* The day without its year. The whole stamp is on the readout's
       title and in the scrubber's bubble, so nothing is lost. */
    const dayShort = day ? day.slice(5) : "";
    const left = Math.max(0, total - 1 - at);
    const nextSpeed = REPLAY_SPEEDS[(REPLAY_SPEEDS.indexOf(speed) + 1) % REPLAY_SPEEDS.length];
    const modeLabel = tt("chart.replay_mode", "Replay");
    const playLabel = playing ? tt("chart.replay_pause", "Pause") : tt("chart.replay_play", "Play");

    return `<div class="tvr-strip${playing ? " is-playing" : ""}">
      <span class="tvr-mode" title="${esc(tt("chart.replay_mode_hint",
        "This chart is replaying history. It is not the live market."))}">
        <i class="tvr-dot" aria-hidden="true"></i><b>${esc(modeLabel)}</b>
      </span>

      <div class="tvr-keys" role="group" aria-label="${esc(modeLabel)}">
        ${key("rewind", tt("chart.replay_rewind", "Back to the start"), I.rewind)}
        ${key("back", tt("chart.replay_back", "Previous candle"), I.stepBack)}
        ${key(playing ? "pause" : "play", playLabel, playing ? I.pause : I.play, "is-main")}
        ${key("fwd", tt("chart.replay_fwd", "Next candle"), I.stepFwd)}
        ${key("end", tt("chart.replay_end_key", "To the last candle"), I.forward)}
      </div>

      <div class="tvr-scrub" style="--tvr-at:${pct.toFixed(3)}%">
        <div class="tvr-track"><i></i></div>
        <output class="tvr-bubble" aria-hidden="true">
          <b>${esc(dayShort ? dayShort + " " + clock : clock)}</b>
          <i data-tpl="${esc(tt("chart.replay_bubble", "bar {n} of {t}"))}">${esc(
            tt("chart.replay_bubble", "bar {n} of {t}")
              .replace("{n}", String(at + 1)).replace("{t}", String(total)))}</i>
        </output>
        <input type="range" class="tvr-seek" ${o.seekAttr || ""}
               min="0" max="${total - 1}" value="${at}" step="1"
               aria-label="${esc(tt("chart.replay_seek", "Replay position"))}"
               aria-valuetext="${esc(stamp)}" />
      </div>

      <div class="tvr-read" title="${esc(stamp)}">
        <b class="mono tvr-at-s">${esc(clock)}</b>
        <span class="tvr-sub mono">
          <span class="tvr-day">${esc(dayShort)}</span>
          <span class="tvr-count">${at + 1} / ${total}</span>
          <span class="tvr-left">${esc(tt("chart.replay_left", "{n} left").replace("{n}", String(left)))}</span>
        </span>
      </div>

      <button type="button" class="tvr-speed-chip" ${attr("speed")} data-speed="${nextSpeed}"
              title="${esc(tt("chart.replay_speed", "Speed"))}"
              aria-label="${esc(tt("chart.replay_speed", "Speed"))}">${speed}&times;</button>
      ${dateCell(o, day)}
      <button type="button" class="tvr-key tvr-exit" ${attr("exit")}
              title="${esc(tt("chart.replay_exit", "Exit replay"))}"
              aria-label="${esc(tt("chart.replay_exit", "Exit replay"))}">${svg(I.close)}</button>
    </div>`;
  }

  function startMainReplay() {
    const c = ui.chart;
    if (!c) return;
    const b = replayBounds();
    const say = (msg) => { if (ui.ctx && ui.ctx.toast) ui.ctx.toast(msg); };
    if (!b.min) { say(tt("chart.replay_nohist", "No history loaded yet.")); return; }
    const n = c.startReplay(b.min, b.max + "T23:59:59");
    if (!n) { say(tt("chart.replay_empty", "No candles in that window.")); return; }
    if (typeof c.seekReplay === "function") c.seekReplay(Math.floor(n * 0.66));
    replaySession(true);
  }
  function replaySession(on) {
    const btn = document.querySelector('[data-cell-replay="1"]');
    if (btn) {
      btn.setAttribute("aria-pressed", String(Boolean(on)));
      btn.classList.toggle("on", Boolean(on));
    }
    const tv = $("tv");
    if (tv) tv.classList.toggle("is-replay", Boolean(on));
    const foot = cellFoot(1);
    if (foot) foot.hidden = !on;
    if (on) { renderReplay(); return; }
    if (foot) foot.innerHTML = "";
  }

  function renderReplay() {
    const host = cellFoot(1);
    if (!host) return;
    host.hidden = false;
    const c = ui.chart;
    const st = c && typeof c.replayState === "function" ? c.replayState() : null;

    if (!st) {
      const b = replayBounds();
      if (!b.min) {
        host.innerHTML = `<p class="tvd-empty">${esc(tt("chart.replay_nohist",
          "No history loaded yet. Scroll back on the chart to download some, then come here."))}</p>`;
        return;
      }
      /* Nothing to offer here. Replay is armed from the button in
         the chart's own header, and this footer only exists while
         one is running; the window picker that used to be offered a
         second time from here was deleted with the dialog. */
      host.hidden = true;
      host.innerHTML = "";
      return;
    }

    const b = replayBounds();
    /* ---- rebuild only when the strip would actually look different --
     *
     * refresh() calls this, and refresh() is called by the chart's
     * onChange - every pan, every zoom, every drawing, every pane
     * selection. Rewriting the footer each time threw away the
     * element under the pointer, which is how a transport ends up
     * being reported as "none of its buttons do anything".
     *
     * Only two things change the SHAPE of this strip: play/pause
     * swaps the middle icon, and the speed chip relabels itself.
     * Everything else is numbers and a position, and those are
     * written into the existing nodes by replayTouch() without
     * disturbing a press or a drag in progress. */
    const want = `${Boolean(replayUI.timer)}|${replayUI.speed}|${Boolean(st.done)}`;
    const live = host.querySelector(".tvr-strip");
    if (live && live.dataset.shape === want) { replayTouch(); return; }

    host.innerHTML = replayBarHtml({
      at: st.at,
      total: st.total,
      time: st.time,
      playing: Boolean(replayUI.timer),
      speed: replayUI.speed,
      min: b.min,
      max: b.max,
      /* This chart's transport speaks data-replay, which the handler
         below has always listened for. */
      attr: (cmd) => (cmd === "speed" ? 'data-replay-speed="1"' : `data-replay="${cmd}"`),
      seekAttr: 'id="tvr-seek"',
      dateId: "tvr-date",
    });
    const made = host.querySelector(".tvr-strip");
    if (made) made.dataset.shape = want;
    if (st.done) {
      const note = document.createElement("p");
      note.className = "tvd-note sub";
      note.textContent = tt("chart.replay_end", "The end of the window. Rewind, or leave replay.");
      host.appendChild(note);
    }
  }

  /** Stop the clock. Called on pause, on leaving, and on unmount. */
  function replayHalt() {
    if (replayUI.timer) { clearInterval(replayUI.timer); replayUI.timer = 0; }
  }

  function replayPlay() {
    replayHalt();
    const c = ui.chart;
    if (!c || !c.replay) return;
    /* One candle every 900ms at 1x. Slow enough to read a bar and
       decide something about it, which is the only speed a manual
       backtest has any value at. */
    replayUI.timer = setInterval(() => {
      const cur = ui.chart;
      if (!cur || !cur.replay) { replayHalt(); renderReplay(); return; }
      const before = cur.replay.at;
      cur.stepReplay(1);
      if (cur.replay.at === before) { replayHalt(); renderReplay(); return; }
      replayTouch();
    }, Math.max(90, Math.round(900 / (replayUI.speed || 1))));
    renderReplay();
  }

  /* The readout only, on every tick of the clock. Re-rendering the
     whole panel eight times a second would destroy the slider under
     the pointer and make the transport buttons un-pressable. */
  function replayTouch() {
    const c = ui.chart;
    const st = c && typeof c.replayState === "function" ? c.replayState() : null;
    if (!st) return;
    const foot = cellFoot(1);
    if (!foot) return;
    const when = String(st.time || "").replace("T", " ");
    const at = foot.querySelector(".tvr-at-s");
    if (at) { at.textContent = when.slice(11, 16) || "--:--"; at.title = when; }
    const seek = $("tvr-seek");
    if (seek) {
      seek.max = String(Math.max(1, st.total - 1));
      seek.setAttribute("aria-valuetext", when);
      if (document.activeElement !== seek) seek.value = String(st.at);
    }
    const n = foot.querySelector(".tvr-count");
    if (n) n.textContent = `${st.at + 1} / ${st.total}`;
    /* The picker's value is the hidden input inside it; its face is
       the button's .dt-text, so both are set through setValue. */
    const day = foot.querySelector(".tvr-date input[type=hidden]");
    if (day) {
      const want = String(st.time || "").slice(0, 10);
      if (day.value !== want) {
        /* Written straight in rather than through setValue: that
           fires an "input", and an input from the thing being
           repainted is a seek back into the repaint. */
        day.value = want;
        const face = foot.querySelector(".tvr-date .dt-text");
        if (face) face.textContent = want;
      }
    }
    /* One number drives the trail, through a custom property on the
       scrubber, so the fill and the thumb cannot disagree. */
    const scrub = foot.querySelector(".tvr-scrub");
    if (scrub) {
      const pct = st.total > 1 ? (st.at / (st.total - 1)) * 100 : 100;
      scrub.style.setProperty("--tvr-at", pct.toFixed(3) + "%");
    }
  }

  function renderProps() {
    const host = $("tvd-props");
    if (!host) return;
    /* The chart the trader picked, not the one the workspace was
       opened on. Reported: selecting a chart in the arrangement and
       then changing a setting changed the OTHER chart - the one that
       happened to be cell one. The menus already asked targetChart();
       this pane did not, so the two halves of the same settings
       disagreed about which chart they were for. */
    const sel = targetChart() || ui.chart;
    const d = sel && sel.selected;
    if (!d) {
      /* An empty pane, nine times out of ten.
       *
       * "Properties" only ever had anything in it while a drawing
       * was selected, and a drawing is selected for a few seconds at
       * a time - so a whole tab of the side panel was, in normal
       * use, a sentence apologising for itself. A tab that is
       * usually blank also teaches the trader not to open it, which
       * is how the one time it IS useful gets missed.
       *
       * So it answers for the chart when nothing is selected. These
       * are the same settings as the top bar's gear menu, bound by
       * the same data-toggle / data-cross / data-magnet handlers -
       * not a second implementation, just a second way in, and the
       * one that does not involve a popover closing the moment you
       * change something. The selected-object editor is unchanged
       * and still takes over the moment there is a selection. */
      const c = sel;
      host.innerHTML = `
        <p class="tvd-note sub">${esc(tt("chart.no_selection",
          "Select an object on the chart, or in the Objects list, to edit it."))}</p>
        <div class="tvm-sec">${esc(tt("chart.appearance", "Appearance"))}</div>
        ${toggleRow("grid", tt("chart.grid", "Grid"), c.grid)}
        <div class="tvm-sec">${esc(tt("chart.crosshair", "Crosshair"))}</div>
        <div class="tvm-choice">
          ${["cross", "dot", "none"].map((m) => `<button type="button" data-cross="${m}"
            class="${c.crosshair === m ? "on" : ""}">${esc(tt("chart.cross_" + m, m))}</button>`).join("")}
        </div>
        <div class="tvm-sec">${esc(tt("chart.scales", "Price scale"))}</div>
        ${toggleRow("auto", tt("chart.auto_scale", "Auto scale"), c.scale.auto)}
        ${toggleRow("log", tt("chart.log_scale", "Logarithmic"), c.scale.log)}
        ${toggleRow("percent", tt("chart.percent_scale", "Percent"), c.scale.percent)}
        <div class="tvm-sec">${esc(tt("chart.drawing", "Drawing"))}</div>
        <div class="tvm-choice">
          ${["off", "weak", "strong"].map((m) => `<button type="button" data-magnet="${m}"
            class="${(ui.chart || c).magnet === m ? "on" : ""}">${esc(tt("chart.magnet_" + m, m))}</button>`).join("")}
        </div>
        ${toggleRow("snaptime", tt("chart.snap_time", "Snap to bar"), (ui.chart || c).snapTime)}`;
      return;
    }
    const fields = fieldsFor(d.kind).map((f) => (FIELD[f] ? FIELD[f](d) : "")).join("");
    host.innerHTML = `
      <div class="tvo-head">
        <input class="ctrl tvo-name" data-prop="name" value="${esc(objectName(d))}" aria-label="${esc(tt("chart.rename", "Name"))}" />
        <button type="button" class="tv-icon tiny" data-obj-lock="${d.id}" aria-pressed="${Boolean(d.locked)}"
          title="${esc(tt("chart.lock", "Lock"))}">${svg(d.locked ? I.lock : I.unlock)}</button>
        <button type="button" class="tv-icon tiny danger" data-obj-del="${d.id}"
          title="${esc(tt("common.delete", "Delete"))}">${svg(I.trash)}</button>
      </div>
      ${kindCaption(d)}
      ${fields}
      ${FIELD.coords(d)}`;
  }

  function refresh() {
    if (typeof ui.syncNav === "function") ui.syncNav();
    renderObjects();
    renderProps();
    renderReplay();
    paintStyleBar();
    markRailState();
    /* The selected pane's history, not cell one's. Undo on a desk of
       four charts has to mean "undo what I just drew", and what the
       trader just drew was on the pane they are working in. */
    const uc = targetChart() || ui.chart;
    const u = $("tv-undo"), r = $("tv-redo");
    if (u) u.disabled = !(uc && uc.canUndo());
    if (r) r.disabled = !(uc && uc.canRedo());
    if (ui.menu === "indicators") {
      const m = $("tv-menu");
      if (m) m.innerHTML = menuIndicators(($("tv-ind-q") || {}).value || "");
    }
  }

  /* Keep the chosen tab in view WITHIN its strip, and nowhere else.

     This was b.scrollIntoView({block:"nearest", inline:"nearest"}), which
     reads like it is scoped and is not: "nearest" only means "do not
     scroll a container the element is already visible in". It still walks
     up and scrolls every scrollable ancestor that cannot see it - and
     .tv was one, because overflow:hidden is a scroll container and the
     closed dock is parked 300px outside it. One call to line up a tab
     shunted the entire workspace sideways. (chart.css now makes .tv
     overflow:clip so it cannot happen again from any direction; this is
     the other half - not asking for it in the first place.)

     So the strip is scrolled by hand. No ancestor is touched, there is
     nothing to get wrong on a right-to-left desk, and a tab inside a
     panel that is not open is simply left alone. */
  function revealInStrip(btn) {
    const strip = btn && typeof btn.closest === "function" ? btn.closest(".tvd-tabs") : null;
    if (!strip) return;
    /* No ancestor is involved, so there is nothing to guard against: if
       the panel happens to be closed the strip is simply lined up ready
       for when it opens. (An earlier draft of this skipped the call for a
       closed dock by asking narrow() - which lives in the other IIFE in
       this file and is not in scope here. It threw on the first render,
       which is the sort of thing a jsdom suite cannot see and a browser
       reports in one line.) */
    if (strip.scrollWidth <= strip.clientWidth + 1) return;
    const start = btn.offsetLeft - strip.offsetLeft;
    const end = start + btn.offsetWidth;
    const view = strip.scrollLeft;
    if (start < view) strip.scrollLeft = start;
    else if (end > view + strip.clientWidth) strip.scrollLeft = end - strip.clientWidth;
  }

  function showDock(tab, focus) {
    ui.dockTab = tab;
    document.querySelectorAll("[data-dock]").forEach((b) => {
      const cur = b.dataset.dock === tab;
      b.classList.toggle("on", cur);
      /* The class paints it; these are what say so out loud. A roving
         tabindex is also what makes Tab leave the strip after one stop
         instead of walking through every tab in it. */
      b.setAttribute("aria-selected", String(cur));
      b.tabIndex = cur ? 0 : -1;
      /* preventScroll, because focusing an element also asks every
         scrollable ancestor to reveal it, and at this width the panel
         this tab belongs to may be parked off-canvas. Revealing it is
         revealInStrip's job and the strip's alone. */
      if (cur && focus) { try { b.focus({ preventScroll: true }); } catch (e) { b.focus(); } }
      if (cur) revealInStrip(b);
    });
    document.querySelectorAll(".tvd-body").forEach((p) => { p.hidden = p.dataset.pane !== tab; });
    const tv = $("tv");
    if (tv && tv.classList.contains("no-dock")) toggleDock(true);
  }

  /* Arrow keys move between tabs, Home and End jump to the ends. This
     is the half of the tab pattern that cannot be done with markup,
     and without it the roving tabindex above would be a trap: one tab
     reachable, the other three unreachable by keyboard entirely. */
  function dockKey(e) {
    const el = e.target;
    const strip = el && typeof el.closest === "function" && el.closest(".tvd-tabs");
    if (!strip) return;
    const keys = { ArrowRight: 1, ArrowLeft: -1, ArrowDown: 1, ArrowUp: -1 };
    /* Hidden tabs are skipped. Replay and Trade swap places in this
       strip, and an arrow key that stopped on the one currently out
       of the strip would land focus on nothing. */
    const items = [...strip.querySelectorAll("[data-dock]")].filter((b) => !b.hidden);
    if (!items.length) return;
    const rtl = (document.documentElement.getAttribute("dir") || "").toLowerCase() === "rtl";
    let next = -1;
    if (e.key === "Home") next = 0;
    else if (e.key === "End") next = items.length - 1;
    else if (keys[e.key]) {
      let step = keys[e.key];
      /* Left and right follow the writing direction; up and down never do. */
      if (rtl && (e.key === "ArrowRight" || e.key === "ArrowLeft")) step = -step;
      const at = items.indexOf(el.closest("[data-dock]"));
      if (at < 0) return;
      next = (at + step + items.length) % items.length;
    } else return;
    e.preventDefault();
    showDock(items[next].dataset.dock, true);
  }

  /**
   * The drawing tools, as a sheet rather than a strip.
   *
   * On a narrow screen the rail used to flatten into a 44px horizontal
   * scroller holding ten tool groups and five switches - twenty-five
   * targets in a band the height of one thumb, most of them off-screen
   * behind a sideways scroll with no indication they were there. Here
   * it opens as a labelled grid instead: everything visible at once,
   * named, and big enough to hit.
   */
  function toggleTools(open) {
    const tv = $("tv");
    if (!tv) return;
    const next = open === undefined ? !tv.classList.contains("tools-open") : !!open;
    /* A tool's menu belongs to the sheet it was opened from. Leaving it
       behind when the sheet goes left it stranded over the chart with
       nothing underneath it and no obvious way to dismiss it. */
    if (!next) closeFlyout();
    tv.classList.toggle("tools-open", next);
    /* The sheet is modal, so the header behind it is out of play. The
       scrim covers it and the CSS stops it reacting to a pointer;
       this is the half neither of those can do, which is keeping the
       header's controls out of the tab order while a sheet is up.

       Cleared again below whenever the sheet is not open, and the
       sheet is forced shut when the phone layout goes away, so there
       is no path that leaves a desktop header inert. */
    const top = tv.querySelector(".tv-top");
    if (top) top.toggleAttribute("inert", next);
    const fab = $("tv-toolsfab");
    if (fab) fab.setAttribute("aria-expanded", next ? "true" : "false");
    // The sheet and the dock both cover the chart; two of them at once
    // leaves nothing to look at.
    if (next) toggleDock(false);
  }

  /**
   * Show or hide the positions dock.
   *
   * It is a row of the grid, so this genuinely resizes the chart rather
   * than parking a panel on top of it - which is the point. The canvas
   * only re-measures when it paints, and the row animates, so the same
   * redrawSoon the side panel uses is needed here too.
   */
  function togglePosDock(open) {
    const tv = $("tv");
    if (!tv) return;
    const next = open === undefined ? !tv.classList.contains("pos-open") : !!open;
    tv.classList.toggle("pos-open", next);
    write(LS_POS, next ? "1" : "0");
    const b = $("tv-pos-toggle");
    if (b) b.setAttribute("aria-pressed", next ? "true" : "false");
    redrawSoon();
  }

  function toggleDock(open) {
    const tv = $("tv");
    if (!tv) return;
    const next = open === undefined ? tv.classList.contains("no-dock") : open;
    tv.classList.toggle("no-dock", !next);
    write(LS_DOCK, next ? "1" : "0");
    const b = $("tv-dock-toggle");
    if (b) b.setAttribute("aria-pressed", next ? "true" : "false");

    // One redraw timed to the end of a CSS transition is a guess, and it
    // was the wrong guess often enough to be reported as the chart
    // disappearing. redrawSoon paints at 0, 120 and 360ms, and the
    // ResizeObserver below catches whatever none of those caught.
    redrawSoon();
  }

  /**
   * Repaint whenever the canvas changes size, whatever caused it.
   *
   * Every redraw in this file is otherwise tied to a specific event -
   * a dock toggle, a fullscreen change, a window resize - and the chart
   * is blank for as long as one of them is missed. A phone keyboard
   * opening, an address bar collapsing, a rotation, a transition that
   * ran longer than expected: none of those are events this code was
   * watching, and all of them change the size of the canvas.
   */
  function watchSize() {
    const box = $("tv-chartbox");
    if (!box || typeof ResizeObserver === "undefined") return;
    if (ui.sizeWatch) { try { ui.sizeWatch.disconnect(); } catch (e) { /* gone */ } }

    /* Coalesced, because a CSS transition fires this on every frame - but
       coalesced with a TRAILING edge, which is the whole point.

       This was a leading-edge throttle: paint on the first notification,
       then silently drop everything for 60ms. A burst of resizes that ENDS
       inside a dropped window therefore left the canvas holding the first,
       mid-flight geometry with no repaint ever scheduled to correct it, and
       a canvas only re-measures when it paints. On a phone the mount is
       exactly such a burst - the dynamic viewport settling as the address
       bar resolves, the rail reflowing at the tablet breakpoint, the
       grid-template-columns transition on .tv-body - so the chart came up
       at the size it had part-way through and stayed there. The only thing
       that fixed it was some later event that forced a paint, which is why
       tapping the dock appeared to be the cure: toggleDock calls
       redrawSoon.

       Now the last notification in a burst always gets its paint. */
    let last = 0;
    let trailing = 0;
    const paint = () => {
      try { if (ui.chart) ui.chart.draw(); } catch (e) { /* unmounted */ }
    };
    ui.sizeWatch = new ResizeObserver(() => {
      const now = Date.now();
      if (now - last < 60) {
        // Inside the quiet window: do not paint now, but guarantee one
        // paint after the burst has finished.
        clearTimeout(trailing);
        trailing = setTimeout(() => { last = Date.now(); paint(); }, 80);
        return;
      }
      last = now;
      clearTimeout(trailing);
      requestAnimationFrame(paint);
    });
    ui.sizeWatch.observe(box);
  }

  /* ========================================================= fullscreen == */

  /** Repaint across a viewport change, which is never a single event. */
  function redrawSoon() {
    [0, 120, 360].forEach((ms) => setTimeout(() => {
      try { if (ui.chart) ui.chart.draw(); } catch (e) { /* unmounted */ }
    }, ms));
  }

  function setFullscreen(on) {
    const tv = $("tv");
    if (!tv) return;
    ui.fullscreen = on;
    document.body.classList.toggle("chart-full", on);
    /* The desk's own fullscreen, and only that.
       It used to ask the browser to fullscreen the whole document as
       well. On a phone that takes the entire screen -- status bar,
       address bar, gesture bar -- and the way out is a system gesture
       rather than anything the desk draws, which is exactly what was
       reported. body.chart-full already hides the navigation and the
       header and hands the chart the whole stage, so the picture is the
       same size inside the app, with the back button still on it.
       Turning fullscreen off still leaves the browser's, in case
       something else (or an older build) put the page into it. */
    try {
      if (!on && document.fullscreenElement && document.exitFullscreen) document.exitFullscreen().catch(() => {});
    } catch (e) { /* the app-level fullscreen is what matters */ }
    redrawSoon();
  }

  /* ========================================================== shortcuts == */

  const SHORTCUT = {};
  GROUPS.forEach((g) => g.tools.forEach((t) => { if (t.key) SHORTCUT[t.key] = t.id; }));

  /* ---- the same table, keyed by the PHYSICAL key ---------------------
   *
   * Reported: "the tools' shortcut keys do not work." They worked
   * perfectly - on an English keyboard.
   *
   * `e.key` is the character the layout produces. On the Persian
   * layout this desk is used in, the key engraved T sends "ف", the
   * key engraved R sends "ق", and so on; not one of them is ever
   * equal to "t" or "r", so the table never matched and every single
   * tool shortcut was dead for every trader not typing in Latin. The
   * tooltips went on advertising "(T)".
   *
   * `e.code` is the key's position on the board and does not change
   * with the layout: the key engraved T is "KeyT" in every language.
   * It is consulted when the character did not match, which keeps
   * the character as the primary - a trader who HAS remapped their
   * board gets what their board says - and makes the engraving work
   * everywhere else. */
  const SHORTCUT_CODE = {};
  Object.keys(SHORTCUT).forEach((k) => {
    if (/^[a-z]$/.test(k)) SHORTCUT_CODE["key" + k] = SHORTCUT[k];
    else if (/^[0-9]$/.test(k)) SHORTCUT_CODE["digit" + k] = SHORTCUT[k];
  });

  /** The tool a key press asks for, by character first and position second. */
  function toolForKey(e) {
    const ch = String(e.key || "").toLowerCase();
    if (SHORTCUT[ch]) return SHORTCUT[ch];
    const code = String(e.code || "").toLowerCase();
    return SHORTCUT_CODE[code] || "";
  }

  function onKey(e) {
    if (!ui.chart || !$("tv")) return;
    /* Someone earlier in the chain has already acted on this - the tab
       strip's arrow keys, for one. Panning the chart as well would move
       the price out from under the trader as a side effect of changing
       a tab. */
    if (e.defaultPrevented) return;
    const el = e.target;
    if (el && /^(input|textarea|select)$/i.test(el.tagName)) return;
    if (el && el.isContentEditable) return;
    /* Ctrl+Z is the keyboard spelling of the undo button, so it has
       to mean the same chart the button does: the selected pane. */
    const c = targetChart() || ui.chart;
    const meta = e.ctrlKey || e.metaKey;

    if (meta && e.key.toLowerCase() === "z") {
      e.preventDefault();
      if (e.shiftKey) c.redo(); else c.undo();
      return;
    }
    if (meta && e.key.toLowerCase() === "y") { e.preventDefault(); c.redo(); return; }
    if (meta) return;

    switch (e.key) {
      case "Escape":
        /* The replay picker is modal and sits over everything, so it
           is the first thing Escape should take down. */
        if (ui.menu) { closeMenu(); return; }
        closeFlyout();
        if (c.cancel()) { markTool(); return; }
        // An armed tool has to be escapable, or "it stays on" becomes "it
        // will not turn off". One press puts the cursor back.
        if (c.tool !== "cursor") { pickTool("cursor"); return; }
        if (c.selected) { c.select(null); return; }
        /* Escape no longer drops fullscreen either. It used to leave the
           chart in the same half-state the device back button did. */
        return;
      case "Delete": case "Backspace":
        if (c.deleteSelected()) e.preventDefault();
        return;
      case "+": case "=": e.preventDefault(); c.zoom(1); return;
      case "-": case "_": e.preventDefault(); c.zoom(-1); return;
      case "ArrowLeft": e.preventDefault(); c.pan(e.shiftKey ? 20 : 3); return;
      case "ArrowRight": e.preventDefault(); c.pan(e.shiftKey ? -20 : -3); return;
      case "Home": e.preventDefault(); c.fit(); return;
      case " ":
        // Held space is temporary navigation, the way every editor does it.
        if (!c._space) { c._space = true; c.canvas.style.cursor = "grab"; }
        e.preventDefault();
        return;
      default: break;
    }
    /* Zoom by POSITION as well, for the same reason the tools are
       matched that way below: on a layout that does not put + and -
       where a Latin board does, those characters never arrive. The
       named keys above - Escape, the arrows, Home - are already
       layout-independent and need no second spelling. */
    if (e.code === "Equal" || e.code === "NumpadAdd") { e.preventDefault(); c.zoom(1); return; }
    if (e.code === "Minus" || e.code === "NumpadSubtract") { e.preventDefault(); c.zoom(-1); return; }

    const want = toolForKey(e);
    if (want) { e.preventDefault(); pickTool(want); }
  }

  function onKeyUp(e) {
    if (e.key === " " && ui.chart) {
      ui.chart._space = false;
      ui.chart.canvas.style.cursor = ui.chart.cursorFor();
    }
  }

  /* ============================================================== bind == */

  function bind(chart, ctx) {
    /* A replay clock belongs to the chart that was mounted, and
       mounting another one - a different symbol, a different
       timeframe - leaves it stepping a chart nobody is looking at. */
    replayHalt();
    ui.chart = chart;
    ui.ctx = ctx || {};
    ui.root = $("tv");
    if (!ui.root) return;

    chart.opts.onChange = () => refresh();

    /* Panning has to update the navigation chrome too.
     *
     * The chart reports a move two ways: changed(), which the panel
     * listens to above, and scrolled(). Dragging only ever called
     * scrolled() - deliberately, because changed() rebuilds the objects
     * list, the properties pane and the style bar, which is far too much
     * to run on every pointermove. So "go to the latest candle" stayed
     * hidden through the entire drag that made it necessary, and only
     * appeared on the next click, which is what finally ran syncNav.
     *
     * syncNav is two reads and a hidden flag, so it is safe on every
     * move. scrolled() carries one listener and app.js already owns it
     * for loading more history, so this wraps rather than replaces it -
     * taking the slot outright would silently stop deep history loading.
     */
    const priorOnScroll = chart.opts.onScroll;
    chart.opts.onScroll = (c) => {
      if (typeof priorOnScroll === "function") {
        try { priorOnScroll(c); } catch { /* nav must still update */ }
      }
      /* syncNav, not ui.syncNav. The shared slot is overwritten by
         whichever bind ran last, so going through it makes this handler
         report on some other chart's offset the moment a second one is
         bound. The declaration below is hoisted into this same call, so
         it is always this chart's. */
      syncNav();
    };
    chart.opts.onToolDone = () => {
      // Back to the cursor after one shape, unless the trader pinned the
      // tool on the rail. Either way the shape just drawn is selected, so
      // its colour and thickness are one click away on the style bar.
      //
      // The brush is the exception, and it is asked for: "the brush
      // should not cut out after one stroke - it should stay, so I can
      // draw with it whenever I want". Freehand is the one tool nobody
      // uses once. Every other tool draws a thing you then adjust; a
      // brush draws a mark, and the next mark is a second later - so
      // disarming after each stroke meant re-arming before each stroke.
      if (STICKY_TOOLS.indexOf(chart.tool) >= 0) return;
      if (!toolLocked() && chart.tool !== "cursor") pickTool("cursor");
    };
    chart.opts.onEdit = () => showDock("props");

    const typeLabel = $("tv-type-label");
    if (typeLabel) {
      const t = CHART_TYPES.find((x) => x.id === chart.type);
      typeLabel.textContent = t ? nameOf("type", t) : chart.type;
    }

    /* ---- rail ---------------------------------------------------------- */
    const rail = $("tv-rail");
    if (rail) rail.onclick = (e) => {
      /* Every switch on this rail acts on the pane the trader picked,
         the same pane pickTool arms. Reading ui.chart here was what
         made the magnet, the bulk locks and Clear all apply to the
         chart the workspace was opened on however many times another
         one had been selected. */
      const chart = armChart(targetChart() || ui.chart);
      const more = e.target.closest("[data-flyout]");
      if (more) {
        const open = more.getAttribute("aria-expanded") === "true";
        closeFlyout();
        if (!open) openFlyout(more.dataset.flyout, more);
        return;
      }
      const b = e.target.closest("[data-tool]");
      if (b) { pickTool(b.dataset.tool); return; }
      /* ---- the group's own area counts as the tool -------------------
       *
       * Asked for: "make it so that clicking in the tool's area too
       * picks that tool."
       *
       * A group is a box holding the tool button and, when the group
       * has more than one tool, the little chevron that opens its
       * list. The box is wider than the button - on a phone it is a
       * third of the sheet - so there is a margin all round the icon
       * that looked exactly like part of the control and did
       * nothing. Pressing anywhere in the group that is not the
       * chevron now arms the group's current tool, which is what the
       * icon in the middle of it says it will do. */
      const grp = e.target.closest(".tvr-group");
      if (grp) {
        const own = grp.querySelector("[data-tool]");
        if (own) { pickTool(own.dataset.tool); return; }
      }
      if (e.target.closest("#tv-magnet")) {
        const next = chart.magnet === "off" ? "weak" : chart.magnet === "weak" ? "strong" : "off";
        chart.setMagnet(next);
        markTool();
        if (ctx.toast) ctx.toast(tt("chart.magnet_" + next, "Magnet: " + next));
        return;
      }
      if (e.target.closest("#tv-toollock")) {
        const next = !toolLocked();
        setToolLock(next);
        markTool();
        if (ctx.toast) {
          ctx.toast(next
            ? tt("chart.tool_lock_on", "Tools stay armed until you switch them off")
            : tt("chart.tool_lock_off", "Tools return to the cursor after one shape"));
        }
        return;
      }
      if (e.target.closest("#tv-lockall")) {
        if (!chart.drawings.length) return;
        const lock = !chart.drawings.every((d) => d.locked);
        chart.eachObject((d) => { d.locked = lock; });
        if (ctx.toast) {
          ctx.toast(lock ? tt("chart.lock_all", "Lock all drawings") : tt("chart.unlock_all", "Unlock all"));
        }
        return;
      }
      if (e.target.closest("#tv-hideall")) {
        if (!chart.drawings.length) return;
        const hide = chart.drawings.some((d) => d.visible !== false);
        chart.eachObject((d) => { d.visible = !hide; });
        if (ctx.toast) {
          ctx.toast(hide ? tt("chart.hide_all", "Hide all drawings") : tt("chart.show_all", "Show all"));
        }
        return;
      }
      if (e.target.closest("#tv-clear")) {
        if (!chart.drawings.length) return;
        const ask = ctx.confirm || ((q, go) => { if (window.confirm(q)) go(); });
        ask(tt("chart.confirm_clear", "Remove every drawing on this chart?"), () => chart.clearDrawings());
      }
    };

    const fly = $("tv-flyout");
    if (fly) fly.onclick = (e) => {
      const b = e.target.closest("[data-tool]");
      if (b) pickTool(b.dataset.tool);
    };

    /* A press anywhere else puts the flyout away.

       It had no outside-close at all: the only ways out were picking
       a tool or pressing the same group button again, so it sat over
       the chart through everything else the trader did - including a
       change of arrangement, which moves the rail out from under it.

       Bound on the document once, like the tools panel's guard below.
       A press on a group button is left alone: the rail's own handler
       decides whether that is a re-open, a different group or a
       close, and closing here first would make a second group button
       open and immediately shut. */
    if (!global.__tvFlyoutBound) {
      global.__tvFlyoutBound = true;
      document.addEventListener("pointerdown", (e) => {
        const f = $("tv-flyout");
        if (!f || f.hidden) return;
        if (!e.target || !e.target.closest) return;
        if (e.target.closest("#tv-flyout")) return;
        if (e.target.closest(".tvr-more")) return;
        closeFlyout();
      }, true);
    }

    /* ---- the chart-tools panel ---------------------------------------- */
    /* One button in the bar, everything else behind it. The panel is
       closed by choosing something in it, by pressing the button
       again, and by a click anywhere else - the last of those is what
       stops it sitting open over the chart after the trader has moved
       on. */
    const kitBtn = $("tv-kit");
    const kitPop = $("tv-kit-pop");
    function showKit(on) {
      if (!kitPop || !kitBtn) return;
      /* A menu opened from this panel is anchored to a button inside
         it. Closing the panel under it leaves a sheet floating over
         the chart attached to nothing, which is what "the rest
         closes and its window stays" describes. They go together. */
      if (!on && ui.menu) closeMenu();
      kitPop.hidden = !on;
      kitBtn.setAttribute("aria-expanded", on ? "true" : "false");
      kitBtn.classList.toggle("on", Boolean(on));
    }
    ui.showKit = showKit;
    if (kitBtn) kitBtn.onclick = (e) => { e.stopPropagation(); showKit(kitPop && kitPop.hidden); };
    document.addEventListener("click", (e) => {
      if (!kitPop || kitPop.hidden) return;
      if (e.target.closest && (e.target.closest("#tv-kit-pop") || e.target.closest("#tv-kit"))) return;
      /* A menu opened FROM the panel is parented to <body>, so a click
         in it is not a click in the panel - and closing the panel
         underneath an open menu would leave the menu anchored to
         nothing. */
      if (e.target.closest && e.target.closest(".tv-menu")) return;
      showKit(false);
    });

    /* ---- top bar ------------------------------------------------------- */
    const top = document.querySelector(".tv-top");
    const onTopClick = (e) => {
      /* Every switch in the header and in the tools panel acts on the
         pane the trader picked - the same one the rail already acts
         on. Reading the bound chart here is what made undo, redo, the
         gap before the price column and the bulk lock/hide/clear keep
         working on the chart the workspace was opened from however
         many times another pane had been selected. */
      const chart = armChart(targetChart() || ui.chart);
      const tf = e.target.closest("[data-tf]");
      if (tf) { if (ctx.onTimeframe) ctx.onTimeframe(tf.dataset.tf); return; }
      const menu = e.target.closest("[data-menu]");
      if (menu) {
        const name = menu.dataset.menu;
        if (ui.menu === name) { closeMenu(); return; }
        if (name === "type") openMenu(menu, name, menuTypes());
        if (name === "indicators") {
          const el = openMenu(menu, name, menuIndicators(""), "wide");
          const q = el.querySelector("#tv-ind-q");
          if (q) { q.focus(); q.oninput = () => { el.innerHTML = menuIndicators(q.value); el.querySelector("#tv-ind-q").focus(); }; }
        }
        if (name === "settings") openMenu(menu, name, menuSettings());
        if (name === "layout") {
          const el = openMenu(menu, name, menuLayouts());
          const field = el.querySelector("#tv-layout-name");
          /* Enter saves. A one-field form that only submits by mouse is
             a form people fill in and then walk away from. */
          if (field) field.onkeydown = (ev) => {
            if (ev.key === "Enter") { ev.preventDefault(); saveLayoutFromMenu(el); }
          };
        }
        return;
      }
      if (e.target.closest("#tv-back")) {
        // Leave fullscreen on the way out.
        //
        // Going back from a fullscreen chart used to land on a desk with
        // no title bar, no navigation and no way to get any of it back
        // except pressing F or Escape - neither of which is discoverable,
        // and neither of which exists on a phone.
        if (ui.fullscreen) setFullscreen(false);
        if (ctx.onBack) ctx.onBack();
        return;
      }
      if (e.target.closest("#tv-undo")) { chart.undo(); return; }
      if (e.target.closest("#tv-redo")) { chart.redo(); return; }
      if (e.target.closest("#tv-dock-toggle")) { toggleDock(); return; }
      if (e.target.closest("#tv-pos-toggle")) { togglePosDock(); return; }
      /* Bound here and not on the chart box: this button lives in the
         header, and a delegated handler only ever sees clicks inside
         the element it is attached to. */
      if (e.target.closest("#tv-headgap")) {
        chart.setHeadGap(!chart.headGapOn());
        ui.syncNav && ui.syncNav();
        return;
      }
    };
    if (top) top.onclick = onTopClick;
    /* The panel's buttons are the header's buttons, moved. One handler
       serves both so a menu cannot behave differently depending on
       which strip it was opened from. */
    if (kitPop) kitPop.onclick = onTopClick;

    /* ---- overlays: the FAB and the two scrims --------------------------
     *
     * These three are built by railHtml/html into .tv-body, NOT into the
     * header - so wiring them onto .tv-top meant their clicks never
     * reached a handler at all. The tools FAB did nothing on a phone,
     * and neither scrim could be tapped to dismiss what it covered.
     * They are bound on #tv, which is the one element that contains all
     * three of them.
     */
    const root = $("tv");
    if (root) root.onclick = (e) => {
      if (e.target.closest("#tv-toolsfab")) { toggleTools(); return; }
      /* The dock's own close button is in the dock, which is a sibling
         of the top bar - the same mistake the comment above records,
         and caught by the same guard. */
      if (e.target.closest("#tv-posdock-close")) { togglePosDock(false); return; }
      if (e.target.closest("#tv-toolscrim")) { toggleTools(false); return; }
      if (e.target.closest("#tv-scrim")) { toggleDock(false); }
    };

    /* ---- menus (delegated on the body, they live outside #tv) ---------- */
    if (!global.__tvMenuBound) {
      global.__tvMenuBound = true;
      document.addEventListener("click", (e) => {
        const menu = $("tv-menu");
        if (!menu) return;
        if (!menu.contains(e.target) && !e.target.closest("[data-menu]")) { closeMenu(); return; }
        const c = ui.chart;
        if (!c) return;
        /* How a chart is DRAWN - its type, its indicators, its scales,
           its crosshair - is applied to the pane the trader selected,
           which with one chart on the stage is the only pane there
           is. Asked for: "let me apply settings to the window I
           picked." Anything that re-charts the workspace (the
           instrument, the interval, the signals feed) stays with the
           workspace, because those fetch. */
        const tc = targetChart() || c;

        /* No instrument or interval rows are handled here any more:
           both live in the chart headers, as the desk's own picker
           and the desk's own dropdown. pickCellSymbol and
           pickCellTimeframe are where a choice lands. */

        const ty = e.target.closest("[data-pick-type]");
        if (ty) {
          tc.setType(ty.dataset.pickType);
          const lbl = $("tv-type-label");
          const def = CHART_TYPES.find((x) => x.id === tc.type);
          if (lbl && def) lbl.textContent = nameOf("type", def);
          menu.innerHTML = menuTypes();
          return;
        }

        const add = e.target.closest("[data-add-ind]");
        if (add) { tc.addIndicator(add.dataset.addInd); menu.innerHTML = menuIndicators(""); return; }
        const del = e.target.closest("[data-ind-del]");
        if (del) { tc.removeIndicator(del.dataset.indDel); menu.innerHTML = menuIndicators(""); return; }
        const vis = e.target.closest("[data-ind-vis]");
        if (vis) {
          const ind = tc.indicators.find((i) => i.id === vis.dataset.indVis);
          if (ind) tc.updateIndicator(ind.id, { visible: ind.visible === false });
          menu.innerHTML = menuIndicators("");
          return;
        }

        const tg = e.target.closest("[data-toggle]");
        if (tg) {
          /* Changing a setting repaints the menu in place and leaves
             it open - the trader is usually changing two or three -
             and keepPlace() puts the list back where it was, because
             a sheet that jumps to the top on every press is a sheet
             you lose your place in. */
          const back = keepPlace(menu);
          const on = tg.getAttribute("aria-pressed") === "true";
          const what = tg.dataset.toggle;
          if (what === "grid") tc.setGrid(!on);
          if (what === "auto") tc.setAutoScale(!on);
          if (what === "log") tc.setLogScale(!on);
          if (what === "percent") tc.setPercentScale(!on);
          if (what === "invert") tc.setInvertScale(!on);
          if (what === "snaptime") tc.setSnapTime(!on);
          if (what === "signals") {
            /* The desk owns this one: it is licence-gated and it
               fetches. Which pane asked goes with it - reported: "the
               signal button has to work separately for each chart."
               One switch driving every frame meant turning signals on
               to read one market lit up all four. */
            const cell = Number((($("tv-stage") || {}).dataset || {}).sel) || 1;
            if (ui.ctx.onSignals) {
              /* onSignals is asynchronous - turning signals ON fetches
                 them before the chart is told to show any - but this
                 menu used to be repainted on the very next line,
                 reading a flag the desk had not set yet. The row came
                 back in the state it started in, so the switch looked
                 dead and the trader pressed it again, turning it
                 straight back off. That is "in the markets list the
                 signals button is easy, on the chart page I have to
                 force it".

                 So: show the new state at once, because the request
                 has been made, and repaint again when the work lands
                 in case it was refused - a locked licence sends them
                 to the upgrade page, and the switch must not be left
                 reading ON. */
              tg.setAttribute("aria-pressed", on ? "false" : "true");
              Promise.resolve(ui.ctx.onSignals(!on, cell))
                .catch(() => {})
                .then(() => {
                  const live = $("tv-menu");
                  if (!live || live.hidden || ui.menu !== "settings") return;
                  const where = keepPlace(live);
                  live.innerHTML = menuSettings();
                  where();
                });
              back();
              return;
            }
            tc.setSignals(tc.signals, !on);
          }
          menu.innerHTML = menuSettings();
          back();
          return;
        }
        const cross = e.target.closest("[data-cross]");
        if (cross) { tc.setCrosshair(cross.dataset.cross); menu.innerHTML = menuSettings(); return; }
        const mag = e.target.closest("[data-magnet]");
        if (mag) { tc.setMagnet(mag.dataset.magnet); markTool(); menu.innerHTML = menuSettings(); return; }

        /* ---- layouts ------------------------------------------------ */
        const sp = e.target.closest("[data-split]");
        if (sp) { applySplit(sp.dataset.split); menu.innerHTML = menuLayouts(); return; }
        if (e.target.closest("#tv-layout-save")) { saveLayoutFromMenu(menu); return; }
        const open = e.target.closest("[data-layout-load]");
        if (open) {
          const lib = global.AurionChartLayouts;
          closeMenu();
          applyLayout(lib && lib.find(layoutsRead(), open.dataset.layoutLoad));
          return;
        }
        const rename = e.target.closest("[data-layout-rename]");
        if (rename) {
          const lib = global.AurionChartLayouts;
          const id = rename.dataset.layoutRename;
          const row = rename.closest(".tvl-row");
          const cur = lib && lib.find(layoutsRead(), id);
          if (!lib || !cur || !row) return;
          /* Edited in the row, not in a prompt: the browser's own
             dialog steals the window and looks like it belongs to
             another application. Enter keeps it, Escape leaves it. */
          row.innerHTML = `<input type="text" class="tvl-name tvl-rename" maxlength="${lib.NAME_MAX}"
            value="${esc(cur.name)}" aria-label="${esc(tt("chart.layout_name", "Layout name"))}">`;
          const field = row.querySelector(".tvl-rename");
          const done = (keep) => {
            if (keep) layoutsWrite(lib.rename(layoutsRead(), id, field.value));
            menu.innerHTML = menuLayouts();
          };
          field.focus();
          field.select();
          field.onkeydown = (ev) => {
            if (ev.key === "Enter") { ev.preventDefault(); done(true); }
            if (ev.key === "Escape") { ev.preventDefault(); done(false); }
          };
          field.onblur = () => done(true);
          return;
        }
        const over = e.target.closest("[data-layout-update]");
        if (over) {
          const lib = global.AurionChartLayouts;
          const cur = lib && lib.find(layoutsRead(), over.dataset.layoutUpdate);
          if (lib && cur && ui.chart) {
            const next = lib.snapshot(ui.chart, ui.ctx || {}, cur.name);
            next.id = cur.id;
            layoutsWrite(lib.save(layoutsRead(), next));
          }
          menu.innerHTML = menuLayouts();
          return;
        }
        const drop = e.target.closest("[data-layout-del]");
        if (drop) {
          const lib = global.AurionChartLayouts;
          if (lib) layoutsWrite(lib.remove(layoutsRead(), drop.dataset.layoutDel));
          menu.innerHTML = menuLayouts();
        }
      });

      /* ---- the replay transport ------------------------------------ */
      document.addEventListener("click", (e) => {
        const c = ui.chart;
        if (!c) return;

        const stop = e.target.closest && e.target.closest('#tvr-stop, [data-replay="exit"]');
        if (stop) {
          replayHalt();
          c.stopReplay();
          renderReplay();
          replaySession(false);
          /* The live price was suppressed throughout; put it back the
             moment the trader is looking at now again. */
          if (ui.ctx && typeof ui.ctx.onReplayEnd === "function") ui.ctx.onReplayEnd();
          return;
        }

        const key = e.target.closest && e.target.closest("[data-replay]");
        if (key) {
          const what = key.dataset.replay;
          if (what === "play") {
            /* Pressing play at the end of the window starts again
               rather than doing nothing, which is what it did: the
               clock armed, found no next bar and halted inside the
               same second. */
            const st = typeof c.replayState === "function" ? c.replayState() : null;
            if (st && st.done) c.seekReplay(0);
            replayPlay();
            return;
          }
          if (what === "pause") { replayHalt(); renderReplay(); return; }
          /* A manual step pauses. Pressing "next candle" while the
             clock is running fights it, and the bar you stepped to is
             gone before you have read it. */
          replayHalt();
          if (what === "fwd") c.stepReplay(1);
          if (what === "back") c.stepReplay(-1);
          if (what === "rewind") c.seekReplay(0);
          /* ...and the mirror of it. A replay is wound back far more
             often than it is wound on, but a transport that can only
             go one way makes the trader drag for the other. */
          if (what === "end") {
            const st2 = typeof c.replayState === "function" ? c.replayState() : null;
            c.seekReplay(Math.max(0, (st2 && st2.total ? st2.total : 1) - 1));
          }
          renderReplay();
          return;
        }

        const sp = e.target.closest && e.target.closest("[data-replay-speed]");
        if (sp) {
          /* The chip carries the speed it will move to, so pressing
             it cycles 0.5 - 1 - 2 - 4 - 8 and round again. */
          replayUI.speed = Number(sp.dataset.speed) || 1;
          if (replayUI.timer) replayPlay();
          else renderReplay();
          return;
        }

        /* ---- the chart settings, from the Properties pane ----------
         *
         * The gear menu's own handler cannot serve these: it opens
         * with `if (!menu.contains(e.target)) { closeMenu(); return; }`,
         * so a click anywhere else on the document - including in the
         * side panel - is treated as a click OUTSIDE the menu and
         * dismisses it. The controls are the same markup and the same
         * chart methods; only the delegation root differs. */
        const pane = e.target.closest && e.target.closest("#tvd-props");
        if (!pane) return;
        /* The selected chart, exactly as the gear menu does it. */
        const pc = targetChart() || c;
        const tg = e.target.closest("[data-toggle]");
        if (tg) {
          const on = tg.getAttribute("aria-pressed") === "true";
          const what = tg.dataset.toggle;
          if (what === "grid") pc.setGrid(!on);
          if (what === "auto") pc.setAutoScale(!on);
          if (what === "log") pc.setLogScale(!on);
          if (what === "percent") pc.setPercentScale(!on);
          /* Snap-to-bar is the same kind of setting as the magnet:
             it governs where a drawing lands. */
          if (what === "snaptime") c.setSnapTime(!on);
          renderProps();
          return;
        }
        const cross = e.target.closest("[data-cross]");
        if (cross) { pc.setCrosshair(cross.dataset.cross); markTool(); renderProps(); return; }
        /* The magnet is a DRAWING setting, and only the workspace
           chart can be drawn on - the rail, the tools and the
           drawings all point at it. Reported: the magnet chosen in
           the Properties pane did not agree with the magnet button
           on the tool rail. It could not: the pane had started
           writing to whichever pane was selected while the rail went
           on reading and writing the workspace chart. One chart owns
           it, and both controls now say the same thing about it. */
        const mag = e.target.closest("[data-magnet]");
        if (mag) { c.setMagnet(mag.dataset.magnet); markTool(); renderProps(); }
      });

      document.addEventListener("input", (e) => {
        const c = ui.chart;
        if (!c) return;
        const p = e.target.closest("[data-ind-param]");
        if (p) {
          const ind = c.indicators.find((i) => i.id === p.dataset.indParam);
          /* A fractional parameter keeps its fraction. `|| 1` was
             turning 0.02 into 0.02 but 0 into 1, and more to the
             point it fought the integer-only field above. */
          if (ind) {
            const raw = Number(p.value);
            const was = Number(ind.params && ind.params[p.dataset.key]);
            /* Clamped to whatever the indicator says is legal, which
               for a session hour includes zero. `raw > 0` was the
               rule before, and under it midnight fell back to 1 -
               every attempt to set a band to start at 00:00 UTC
               silently moved it to 01:00. */
            const def = (global.AurionSeries || {}).INDICATOR_BY_ID || {};
            const bound = ((def[ind.type] || {}).bounds || {})[p.dataset.key];
            const floor = bound ? bound[0]
              : (Number.isFinite(was) && !Number.isInteger(was) ? 0.001 : 1);
            const ceil = bound ? bound[1] : Infinity;
            const next = Number.isFinite(raw)
              ? Math.min(ceil, Math.max(floor, raw))
              : floor;
            c.updateIndicator(ind.id, { params: { [p.dataset.key]: next } });
          }
        }
        /* Scrubbing. Dragging the slider pauses, because a clock
           running under the thumb puts the chart somewhere other
           than where the thumb was let go. */
        const oq = e.target.closest("#tvd-obj-q");
        if (oq) {
          ui.objQuery = oq.value;
          renderObjects();
          /* The list was just rebuilt, so the box being typed into is
             gone. Put the caret back where it was, or the filter
             accepts exactly one character at a time. */
          const again = $("tvd-obj-q");
          if (again) { again.focus(); try { again.setSelectionRange(again.value.length, again.value.length); } catch (err) { /* */ } }
          return;
        }
        const day = e.target.id === "tvr-date" ? e.target : null;
        if (day && c.replay) {
          /* The first bar on or after the day chosen. A date the
             window does not reach lands on its nearest end, which is
             what a trader means by "take me to there". */
          replayHalt();
          const all = (c._all || c.bars || []);
          const want = String(day.value || "");
          let i = all.findIndex((b) => String(b.time || b.t || "").slice(0, 10) >= want);
          if (i < 0) i = all.length - 1;
          c.seekReplay(Math.max(0, i));
          renderReplay();
          return;
        }
        const seek = e.target.closest("#tvr-seek");
        if (seek && c.replay) {
          /* Dragging the bar does NOT stop the run.
             Reported as part of "the player is in a bad way": every
             touch of the scrubber silently paused it, so scrubbing
             back a few bars to look at something and letting go left
             a player that had to be started again. The clock keeps
             its own time; only the position moves. */
          c.seekReplay(Number(seek.value) || 0);
          replayTouch();
        }
      });
      /* Before onKey: the tab strip owns the arrow keys while focus is
         inside it, and the chart's own arrow-key panning must not also
         fire and scroll the price out from under the trader. */
      document.addEventListener("keydown", dockKey);
      document.addEventListener("keydown", onKey);
      document.addEventListener("keyup", onKeyUp);
      document.addEventListener("fullscreenchange", () => {
        /* Deliberately not calling setFullscreen(false) here.
           On Android the device's own back button exits the browser's
           fullscreen, and this listener used to take the desk's
           fullscreen down with it -- so back collapsed the chart to a
           window while leaving the trader on the chart page, which is
           neither where they were nor where they asked to go. The
           browser's fullscreen and the desk's are now separate: losing
           the first leaves the chart filling the desk, and the only way
           out of the chart is its own back button, which lands on the
           charts list. */
        // The browser resizes the viewport over a transition, so the frame
        // painted on the way in is the old geometry. The engine's resize
        // observer catches most of it; this covers the case where the box
        // keeps its size and only the viewport units behind it change.
        redrawSoon();
      });
      // Turning a phone while the chart is fullscreen swaps width for
      // height with no element resize at all on some browsers.
      window.addEventListener("orientationchange", redrawSoon);
    }

    // And the catch-all, for every size change nothing above predicted.
    watchSize();

    /* Mount gets the same treatment every other viewport change already
       got. Opening the chart is a layout change like any other - arguably
       the largest one - yet it was the only one with no repaint ladder
       behind it, so a first paint taken before the layout settled was
       never corrected and the trader had to poke something to fix it.
       0/120/360ms, the same three beats as a dock toggle. */
    redrawSoon();

    /* ---- the positions dock ------------------------------------------- */
    /* Shut by default on a phone for the same reason the side panel
       is: the chart is what was opened, and a quarter of a small
       screen is too much to spend before being asked. */
    togglePosDock(posNarrow() ? false : read(LS_POS, "0") === "1");

    /* ---- the tool sheet is dragged shut, like the settings one --------- */
    if (typeof attachSheetDrag === "function") {
      attachSheetDrag({
        handle: $("tv-rail-grab"),
        sheet: $("tv-rail"),
        scrim: $("tv-toolscrim"),
        body: $("tv-rail"),
        isOpen: () => { const tv = $("tv"); return !!tv && tv.classList.contains("tools-open"); },
        close: () => toggleTools(false),
      });
    }
    /* A bottom sheet is a phone thing. Carried into the desktop
       layout it becomes a class with no rules behind it - harmless to
       look at, except that the header would stay inert and the trader
       would have a dead top bar and nothing on screen explaining it.
       Rotating a phone into landscape crosses this line too. */
    if (typeof window.matchMedia === "function") {
      const phone = window.matchMedia("(max-width: 760px)");
      const onLeave = (e) => { if (!e.matches) toggleTools(false); };
      if (typeof phone.addEventListener === "function") phone.addEventListener("change", onLeave);
      else if (typeof phone.addListener === "function") phone.addListener(onLeave);
    }
    if (typeof attachSheetEdgeOpen === "function") {
      attachSheetEdgeOpen({
        stage: $("tv-chartbox"),
        isOpen: () => { const tv = $("tv"); return !!tv && tv.classList.contains("tools-open"); },
        open: () => toggleTools(true),
        when: () => window.matchMedia("(max-width: 760px)").matches,
      });
    }

    /* ---- navigation -----------------------------------------------------
     *
     * Delegated on the stage, not on cell one's box: every pane has
     * this cluster now, and each press acts on the chart of the pane
     * it was pressed in. Reported: these five only existed on the
     * chart entered from the EA list.
     */
    const stageEl = $("tv-stage");
    if (stageEl) stageEl.addEventListener("click", (e) => {
      const b = e.target.closest("[data-nav]");
      if (!b) return;
      const n = Number(b.dataset.navCell) || 1;
      const c = chartOfCell(n);
      if (!c) return;
      /* Pressing anything in a pane is also choosing that pane. */
      selectCell(n);
      const cmd = b.dataset.nav;
      if (cmd === "zin") c.zoom(1);
      else if (cmd === "zout") c.zoom(-1);
      else if (cmd === "auto") c.setAutoScale(true);
      else if (cmd === "fit") c.fit();
      else if (cmd === "latest") c.scrollToLatest();
      syncNav();
    });

    /* The jump button is only useful when the live edge is off-screen, and
       a control that does nothing is worse than no control - so it is
       answered for every pane, each from its own chart. */
    function syncNav() {
      document.querySelectorAll("[data-nav=\"latest\"]").forEach((b) => {
        const c = chartOfCell(Number(b.dataset.navCell) || 1);
        b.hidden = !c || c.atLatest();
      });
      const hg = $("tv-headgap");
      const tc = targetChart() || chart;
      if (hg && tc) {
        const on = tc.headGapOn();
        hg.classList.toggle("on", on);
        hg.setAttribute("aria-pressed", on ? "true" : "false");
      }
    }
    ui.syncNav = syncNav;

    /* Belt and braces, because onScroll is a single slot owned by
       app.js and a future assignment there would silently take this
       handler away again - which is exactly how the button came to need
       a click in the first place. Lifting the finger re-reads the
       offset no matter what happened to the callback, so the worst case
       degrades to "appears when the pan ends" instead of "never". Two
       reads and a hidden flag; cheap enough to run on every release. */
    if (chart && chart.canvas && chart.canvas.addEventListener) {
      ["pointerup", "pointercancel", "lostpointercapture"].forEach((ev) =>
        chart.canvas.addEventListener(ev, () => syncNav()));
    }

    syncNav();

    /* ---- selection style bar ------------------------------------------- */
    const styleBar = $("tv-style");
    if (styleBar) {
      // Stop the chart from treating a click on the bar as a click on the
      // canvas behind it, which would deselect the very shape being styled.
      ["mousedown", "pointerdown", "touchstart"].forEach((ev) =>
        styleBar.addEventListener(ev, (e) => {
          // Stop the chart from treating a press on the bar as a press on
          // the canvas behind it, which would deselect the very shape
          // being styled. The drag handle is exempt: it needs the press.
          if (!e.target.closest || !e.target.closest("[data-style-grab]")) e.stopPropagation();
        }));

      /* ---- taken on PRESS, not on click -------------------------------
       *
       * Reported: "I put a drawing on the chart and then I cannot
       * apply any setting with the floating toolbar."
       *
       * Nothing was wrong with the handlers. A click is only
       * delivered if the press and the release happen on the SAME
       * element - and the press itself changes the drawing, which
       * makes the chart publish a change, which runs paintStyleBar(),
       * which rewrites the bar's innerHTML. By the time the finger
       * came up, the button it went down on had been replaced by a
       * different node with the same markup, so no click was ever
       * produced and the bar looked inert. The first press of a
       * session sometimes worked and the next never did, which is
       * exactly how it was described.
       *
       * Acting on pointerdown settles it: the press is the decision,
       * and it cannot be lost to a repaint that the press caused. */
      const styleAct = (e) => {
        /* Whichever chart is selected - the bar is one element that
           moves between the panes, so the chart it was bound with is
           not necessarily the chart it is floating over. */
        const c = targetChart() || ui.chart;
        const d = c && c.selected;
        if (!d || !e.target.closest) return;
        const dot = e.target.closest("[data-swatch]");
        if (dot) { e.preventDefault(); c.updateObject(d.id, { color: dot.dataset.swatch }); return; }
        const w = e.target.closest("[data-swidth]");
        if (w) { e.preventDefault(); c.updateObject(d.id, { width: Number(w.dataset.swidth) }); return; }
        if (e.target.closest("[data-style-price]")) {
          e.preventDefault();
          c.updateObject(d.id, { showPrice: d.showPrice === false });
          return;
        }
        if (e.target.closest("[data-style-more]")) { e.preventDefault(); showDock("props"); return; }
        if (e.target.closest("[data-style-del]")) { e.preventDefault(); c.removeObject(d.id); }
      };
      styleBar.addEventListener("pointerdown", styleAct);
      styleBar.oninput = (e) => {
        /* The selected pane here too. This read the bound chart, so
           the custom-colour picker wrote to the workspace chart while
           the swatches beside it wrote to the pane the trader was
           actually drawing on. */
        const c = targetChart() || ui.chart;
        const d = c && c.selected;
        if (d && e.target.dataset.styleColor !== undefined) {
          c.updateObject(d.id, { color: e.target.value }, { quiet: true });
        }
      };

      /* ---- and it can be moved out of the way -------------------------
       *
       * Asked for: "make the floating bar something I can move around
       * the chart." It is pinned over the drawing it describes, which
       * is right until the drawing is in the corner you need to see.
       * Dragged by its handle, kept inside the box it floats over, and
       * remembered for the session so it does not jump back the next
       * time something is selected. */
      styleBar.addEventListener("pointerdown", (e) => {
        const grab = e.target.closest && e.target.closest("[data-style-grab]");
        if (!grab) return;
        e.preventDefault();
        const box = styleBar.parentElement;
        if (!box) return;
        const br = box.getBoundingClientRect();
        const sr = styleBar.getBoundingClientRect();
        const offX = e.clientX - sr.left;
        const offY = e.clientY - sr.top;
        const move = (ev) => {
          const x = Math.max(4, Math.min(ev.clientX - br.left - offX, br.width - sr.width - 4));
          const y = Math.max(4, Math.min(ev.clientY - br.top - offY, br.height - sr.height - 4));
          ui.stylePos = { x, y };
          placeStyleBar();
        };
        const up = () => {
          document.removeEventListener("pointermove", move);
          document.removeEventListener("pointerup", up);
          document.removeEventListener("pointercancel", up);
          styleBar.classList.remove("is-dragging");
        };
        styleBar.classList.add("is-dragging");
        document.addEventListener("pointermove", move);
        document.addEventListener("pointerup", up);
        document.addEventListener("pointercancel", up);
      });
    }

    /* ---- dock ----------------------------------------------------------- */
    const dock = $("tv-dock");
    if (dock) {
      dock.onclick = (e) => {
        if (e.target.closest("#tv-dock-close")) { toggleDock(false); return; }
        const tab = e.target.closest("[data-dock]");
        if (tab) { showDock(tab.dataset.dock); return; }

        const pick = e.target.closest("[data-obj-pick]");
        if (pick) { chart.selectById(pick.dataset.objPick); showDock("props"); return; }
        const vis = e.target.closest("[data-obj-vis]");
        if (vis) {
          const d = chart.getObject(vis.dataset.objVis);
          if (d) chart.updateObject(d.id, { visible: d.visible === false });
          return;
        }
        const lock = e.target.closest("[data-obj-lock]");
        if (lock) {
          const d = chart.getObject(lock.dataset.objLock);
          if (d) chart.updateObject(d.id, { locked: !d.locked });
          return;
        }
        const del = e.target.closest("[data-obj-del]");
        if (del) { chart.removeObject(del.dataset.objDel); return; }

        const bulk = e.target.closest("[data-bulk]");
        if (bulk) {
          const what = bulk.dataset.bulk;
          if (what === "hide") chart.eachObject((d) => { d.visible = false; });
          if (what === "show") chart.eachObject((d) => { d.visible = true; });
          if (what === "lock") chart.eachObject((d) => { d.locked = true; });
          if (what === "unlock") chart.eachObject((d) => { d.locked = false; });
          if (what === "delete") {
            if (!chart.drawings.length) return;
            const ask = ctx.confirm || ((q, go) => { if (window.confirm(q)) go(); });
            ask(tt("chart.confirm_clear", "Remove every drawing on this chart?"), () => chart.clearDrawings());
          }
          return;
        }

        const style = e.target.closest("[data-prop-style]");
        if (style && chart.selected) { chart.updateObject(chart.selected.id, { style: style.dataset.propStyle }); return; }
        const tog = e.target.closest("[data-prop-toggle]");
        if (tog && chart.selected) {
          const k = tog.dataset.propToggle;
          chart.updateObject(chart.selected.id, { [k]: !chart.selected[k] });
          return;
        }
        /* A pair of buttons that SET a boolean rather than flip it.
           "Left / Right" is one choice with two states, and a toggle
           would let both of them look off - a control showing neither
           answer to a question that always has one. */
        const setOn = e.target.closest("[data-prop-on]");
        if (setOn && chart.selected) {
          chart.updateObject(chart.selected.id, { [setOn.dataset.propOn]: true });
          return;
        }
        const setOff = e.target.closest("[data-prop-off]");
        if (setOff && chart.selected) {
          chart.updateObject(chart.selected.id, { [setOff.dataset.propOff]: false });
          return;
        }
        /* The same idea for a choice of more than two. The value is
           carried on the button rather than inferred from its
           position, so adding a fourth mode is a fourth button and
           not a re-numbering. */
        const setVal = e.target.closest("[data-prop-set]");
        if (setVal && chart.selected) {
          chart.updateObject(chart.selected.id,
            { [setVal.dataset.propSet]: setVal.dataset.propValue });
          return;
        }
        if (e.target.closest("#tvo-addlevel") && chart.selected) {
          const v = Number(($("tvo-newlevel") || {}).value);
          if (!Number.isFinite(v)) return;
          const levels = chart.fibLevels(chart.selected).concat([{ value: v, label: (v * 100).toFixed(1) + "%", visible: true }]);
          levels.sort((a, b) => a.value - b.value);
          chart.updateObject(chart.selected.id, { levels });
        }
      };

      dock.oninput = (e) => {
        const d = chart.selected;
        const t = e.target;
        /* The readout and the filled track, before anything else, and
           unconditionally: a slider has to answer the drag even on the
           frame where the object write is skipped. */
        if (t.type === "range") syncRange(t);
        if (t.dataset.prop && d) {
          chart.updateObject(d.id, { [t.dataset.prop]: t.type === "range" ? Number(t.value) : t.value }, { quiet: true });
          if (t.dataset.prop === "name") renderObjects();
          return;
        }
        if (t.dataset.propNum && d) { chart.updateObject(d.id, { [t.dataset.propNum]: Number(t.value) }, { quiet: true }); return; }
        if (t.dataset.propBool && d) { chart.updateObject(d.id, { [t.dataset.propBool]: t.checked }, { quiet: true }); return; }
        if (t.dataset.coord && d) {
          const pt = d[t.dataset.coord];
          if (pt) { pt.p = Number(t.value); chart.persist(); chart.draw(); }
          return;
        }
        if (t.dataset.price && d) {
          const key = t.dataset.price;
          const v = Number(t.value);
          if (!Number.isFinite(v)) return;
          if (!d[key] && d.b) d[key] = { t: "", p: v, gi: d.b.gi, gx: d.b.gx };
          else d[key].p = v;
          chart.persist();
          chart.draw();
          // Only the derived block is rebuilt. Re-rendering the whole panel
          // would replace the field being typed into and send the caret to
          // the end on every keystroke.
          const sums = $("tvo-derived");
          if (sums) sums.innerHTML = positionSums(d);
          renderObjects();
          return;
        }
        if (t.dataset.levelVis !== undefined && d) {
          const levels = chart.fibLevels(d);
          levels[Number(t.dataset.levelVis)].visible = t.checked;
          chart.updateObject(d.id, { levels }, { quiet: true });
          return;
        }
        if (t.dataset.levelColor !== undefined && d) {
          const levels = chart.fibLevels(d);
          levels[Number(t.dataset.levelColor)].color = t.value;
          chart.updateObject(d.id, { levels }, { quiet: true });
        }
      };
    }

    /* ---- the split -------------------------------------------------- */
    const stage = $("tv-stage");
    if (stage) {
      /* Restored, because a workspace that forgets how many charts
         were on it is a workspace that has to be set up every
         morning. */
      applySplit(splitRead());
      /* Delegated on the desk, not on the stage.

         With a single chart the main cell's header is MOVED into the
         top bar - that is what "the header should be as it was"
         means - and a listener bound to the stage stops seeing it
         the moment it leaves. That is exactly how the instrument
         button came to do nothing. The desk contains both places. */
      const desk = ui.root || stage;

      /* Pointer-down, not click: choosing the pane has to happen
         before the gesture that follows it - a drag on a companion
         chart is a pan of THAT chart, and selecting it afterwards
         would be a frame too late. */
      desk.addEventListener("pointerdown", (e) => {
        const cell = e.target.closest(".tv-cell");
        if (cell) selectCell(Number(cell.dataset.cell));
      }, true);
      desk.addEventListener("click", (e) => {
        const max = e.target.closest("[data-cell-max]");
        if (max) { maximiseCell(Number(max.dataset.cellMax)); return; }
        const rep = e.target.closest("[data-cell-replay]");
        if (rep) { toggleCellReplay(Number(rep.dataset.cellReplay)); return; }
      });
    }

    /* The headers' two controls are the desk's, so the desk fills
       them - here as well as after every split, because a single
       chart never goes through onSplit's companion list. */
    mountCellPickers();

    /* The positions panel's height, restored before anything measures
       the chart - a canvas sized against the default and then moved
       is a resize the trader can see. */
    bindPosGrip();

    loadDockState();
    markTool();
    startClock();
    refresh();
  }

  /* ------------------------------------------------------------ clock --
   *
   * One interval for the workspace, started by bind() and stopped by
   * the next bind or by the halt the desk already calls on unmount.
   * A chart page that keeps a second clock running per mount is a
   * chart page that ticks four times a second after an hour of use.
   */
  function startClock() {
    stopClock();
    const paint = () => {
      const el = $("tv-clock");
      if (!el) { stopClock(); return; }
      const d = new Date();
      const p = (n) => String(n).padStart(2, "0");
      // Written out of the UTC parts rather than through toLocaleTimeString:
      // the desk runs in three locales and two calendars, and a clock that
      // is labelled UTC has to BE UTC in all of them.
      el.textContent = `${p(d.getUTCHours())}:${p(d.getUTCMinutes())}:${p(d.getUTCSeconds())} UTC`;
    };
    paint();
    ui.clockTimer = setInterval(paint, 1000);
  }
  function stopClock() {
    if (ui.clockTimer) clearInterval(ui.clockTimer);
    ui.clockTimer = 0;
  }

  /* The watchlist painter went with the pane it filled. */

  /* paintQuote is gone with the header's numbers. The desk still has
     every tick; nothing in this file prints one any more. */

  function loadDockState() {
    const tv = $("tv");
    if (!tv) return;
    const open = !tv.classList.contains("no-dock");
    const b = $("tv-dock-toggle");
    if (b) b.setAttribute("aria-pressed", open ? "true" : "false");
    /* A remembered tab of "replay" would select a tab that is hidden
       until a replay is running. The strip is pointed at the session
       the chart is actually in. */
    replaySession(Boolean(ui.chart && ui.chart.replay));
    if (!(ui.chart && ui.chart.replay)) {
      const want = ui.dockTab === "replay" ? "objects" : (ui.dockTab || "objects");
      showDock(want);
    }
    if (!open) tv.classList.add("no-dock");
  }

  /**
   * Take down everything this workspace parented to <body>.
   *
   * The settings popover and the replay dialog are appended to the
   * document - they have to be, or an element-level fullscreen would
   * not paint them - so rebuilding the stage does NOT remove them.
   * Reported: turning on strategy signals from the chart's settings
   * menu on a freemium licence sends the trader to the upgrade page,
   * and the menu is still sitting on top of it. The menu belongs to a
   * chart that is no longer on screen.
   *
   * One sweep rather than a close call at each gate, because every
   * premium switch in that menu has the same exit and the next one
   * added would have the same bug.
   */
  function sweepFloating() {
    closeMenu();
    /* The tool-group flyout and the tools panel go with it.

       Both are anchored to a button in the rail by absolute
       coordinates, and both live outside the stage, so neither is
       removed when the stage is rebuilt. Rearranging the workspace
       moves the rail out from under them and leaves a sheet of tool
       names floating over the charts, attached to nothing. Reported
       as "if I switch to an arrangement and the tool menu goes,
       these stay". */
    closeFlyout();
    if (ui.showKit) { try { ui.showKit(false); } catch (e) { /* not fatal */ } }
    // The clock too: it is a second-by-second timer on a workspace
    // that is being taken down, which is exactly the kind of thing
    // that survives a view change and ticks for the rest of a session.
    stopClock();
  }

  /* The split arrangements live in the controller, not in the
     description layer above - they are behaviour, and the export
     block up there runs before this half of the file exists. */
  Object.assign(UI, { SPLITS, splitRead, applySplit });
  Object.assign(UI, {
    bind, refresh, pickTool, setFullscreen, showDock, closeMenu, sweepFloating,
    markTool, markRailState,
    /* The desk unmounts this workspace on every view change, and a
       setInterval that outlives its chart is a chart being stepped
       in the background for the rest of the session. */
    replayHalt, renderReplay,
    /* One transport for every chart on the stage: the desk draws the
       companions' footers with the same builder this file uses for
       the workspace chart's own. */
    replayBarHtml,
    /* Fed by the desk, which owns the ticks and the precision. */
    stopClock,
    /* Exported so the tab strip's keyboard map can be exercised against
       a rendered panel without standing up a whole chart engine. */
    dockKey,
    /* ---- the three the DESK calls, and the reason this list exists --
     *
     * `ui` is this IIFE's own private object. Writing `ui.adoptChart =
     * adoptChart` does NOT put anything on window.AurionChartUI, which
     * is the object app.js holds - and app.js guards every one of
     * these calls, so each failure was silent:
     *
     *   mountCellPickers  the desk fills the headers of the cells an
     *                     arrangement creates. Unexported, the guard in
     *                     mountChartPickers() returned at once, so a
     *                     companion's instrument drawer was never wired
     *                     and its interval was a bare <select> that
     *                     nothing listened to. That is the whole of
     *                     "the drawer does not change the chart" and
     *                     "the interval does not change on the other
     *                     charts".
     *   adoptChart        a companion joins the workspace: its drawings
     *                     reach the objects list, its selection raises
     *                     the editor, the rail acts on it. Unexported,
     *                     every pane but the first was a picture.
     *   targetChart       which chart the desk's own furniture follows.
     *                     Unexported, deskChart() fell back to the
     *                     workspace chart every time, which is why the
     *                     live analysis and the activity only ever
     *                     described the chart entered from the EA list.
     *
     * Anything the desk calls goes in THIS list, not on `ui`. */
    mountCellPickers, adoptChart, targetChart, chartOfCell,
    isFullscreen: () => ui.fullscreen,
  });
})(typeof window !== "undefined" ? window : this);
