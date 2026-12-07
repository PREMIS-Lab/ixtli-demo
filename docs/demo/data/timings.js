window.IXTLI_DEMO_TIMINGS = {
  "stages": [
    {"key": "open", "label": "Open slide"},
    {"key": "thumbnail", "label": "Thumbnail (1024 px)"},
    {"key": "lowres", "label": "1.25x view"},
    {"key": "selector", "label": "Selector"},
    {"key": "tile_read", "label": "Tile reading"},
    {"key": "encoder", "label": "Encoder (CONCH v1.5)"},
    {"key": "aggregator", "label": "Aggregator"}
  ],
  "methods": [
    {"key": "ixtli256", "label": "Ixtli", "ours": true},
    {"key": "ats", "label": "ATS"},
    {"key": "zoommil", "label": "ZoomMIL"},
    {"key": "hdmil", "label": "HDMIL"},
    {"key": "admil", "label": "ADMIL"},
    {"key": "eagle", "label": "EAGLE"},
    {"key": "lrmil", "label": "LRMIL"},
    {"key": "full", "label": "Full bag (ABMIL)", "reference": true},
    {"key": "thumbcnn", "label": "Thumbnail CNN"}
  ],
  "devices": {
    "gpu": {"label": "GPU", "description": "one NVIDIA A100 (40 GB) with three CPU cores, median of 30 test slides", "speed": 1},
    "cpu": {"label": "CPU", "description": "three cores of an Intel Xeon Silver 4214R, float32, median of 5 test slides", "speed": 600}
  },
  "dataset": {
    "label": "TCGA-BRCA ER",
    "task": "ER status from H&E",
    "auroc_source": "AUROC: mean test AUROC over ten folds, Table 1.",
    "auroc": {"ixtli256": 0.901, "ats": 0.88, "zoommil": 0.891, "hdmil": 0.859, "admil": 0.876, "eagle": 0.872, "lrmil": 0.894, "full": 0.9, "thumbcnn": 0.646},
    "mb_source": "MB: megabytes read per slide, Table 1.",
    "mb": {"ixtli256": 27.5, "ats": 27.5, "zoommil": 143, "hdmil": 612, "admil": 751, "eagle": 751, "lrmil": 142, "full": 751, "thumbcnn": 4.59},
    "times": {
      "gpu": {
        "source": "GPU: totals from Fig. 4, stages from Fig. E.1 (LRMIL’s stages from the same runs).",
        "methods": {
          "ixtli256": {"total": 8.55, "stages": {"open": 0.262, "thumbnail": 0.563, "lowres": 0, "selector": 0.018, "tile_read": 6.31, "encoder": 1.28, "aggregator": 0.001}},
          "ats": {"total": 8.33, "stages": {"open": 0.061, "thumbnail": 0.583, "lowres": 0, "selector": 0.037, "tile_read": 6.0, "encoder": 1.26, "aggregator": 0.001}},
          "zoommil": {"total": 35.7, "stages": {"open": 0.059, "thumbnail": 0, "lowres": 0, "selector": 0, "tile_read": 27.0, "encoder": 8.65, "aggregator": 0.004}},
          "hdmil": {"total": 43.0, "stages": {"open": 0.072, "thumbnail": 0, "lowres": 2.18, "selector": 0.75, "tile_read": 25.4, "encoder": 12.6, "aggregator": 0.002}},
          "admil": {"total": 120, "stages": {"open": 0.061, "thumbnail": 0, "lowres": 0, "selector": 5.52, "tile_read": 112, "encoder": 1.24, "aggregator": 0.001}},
          "eagle": {"total": 159, "stages": {"open": 0.318, "thumbnail": 0, "lowres": 0, "selector": 24.0, "tile_read": 134, "encoder": 1.23, "aggregator": 0}},
          "lrmil": {"total": 50.7, "stages": {"open": 0.908, "thumbnail": 0, "lowres": 0, "selector": 0, "tile_read": 28.2, "encoder": 22.8, "aggregator": 0.001}},
          "full": {"total": 185, "stages": {"open": 0.231, "thumbnail": 0, "lowres": 0, "selector": 0, "tile_read": 94.7, "encoder": 86.2, "aggregator": 0.002}},
          "thumbcnn": {"total": 0.636, "stages": {"open": 0.072, "thumbnail": 0.519, "lowres": 0, "selector": 0, "tile_read": 0, "encoder": 0, "aggregator": 0.008}}
        }
      },
      "cpu": {
        "source": "CPU: totals from Fig. 4; stages and the Thumbnail CNN from the same runs.",
        "methods": {
          "ixtli256": {"total": 1267, "stages": {"open": 0.199, "thumbnail": 0.963, "lowres": 0, "selector": 4.39, "tile_read": 2.46, "encoder": 1258, "aggregator": 0.005}},
          "ats": {"total": 1302, "stages": {"open": 0.212, "thumbnail": 0.953, "lowres": 0, "selector": 0.123, "tile_read": 2.72, "encoder": 1299, "aggregator": 0.002}},
          "zoommil": {"total": 8505, "stages": {"open": 0.199, "thumbnail": 0, "lowres": 0, "selector": 0, "tile_read": 7.93, "encoder": 8497, "aggregator": 0.039}},
          "hdmil": {"total": 12397, "stages": {"open": 0.034, "thumbnail": 0, "lowres": 1.68, "selector": 0.179, "tile_read": 2.56, "encoder": 12393, "aggregator": 0.188}},
          "admil": {"total": 1675, "stages": {"open": 0.138, "thumbnail": 0, "lowres": 0, "selector": 391, "tile_read": 3.45, "encoder": 1284, "aggregator": 0.003}},
          "eagle": {"total": 3326, "stages": {"open": 0.186, "thumbnail": 0, "lowres": 0, "selector": 2063, "tile_read": 5.36, "encoder": 1260, "aggregator": 0.001}},
          "lrmil": {"total": 21294, "stages": {"open": 0.419, "thumbnail": 0, "lowres": 0, "selector": 0, "tile_read": 4.36, "encoder": 21289, "aggregator": 0.058}},
          "full": {"total": 82509, "stages": {"open": 0.092, "thumbnail": 0, "lowres": 0, "selector": 0, "tile_read": 8.04, "encoder": 82486, "aggregator": 0.208}},
          "thumbcnn": {"total": 1.99, "stages": {"open": 0.015, "thumbnail": 0.545, "lowres": 0, "selector": 0, "tile_read": 0, "encoder": 0, "aggregator": 1.52}}
        }
      }
    }
  }
};
