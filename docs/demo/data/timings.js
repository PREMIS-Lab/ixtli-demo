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
    {"key": "ixtli256", "label": "Ixtli (k = 256)", "ours": true},
    {"key": "ixtli4", "label": "Ixtli (k = 4)", "ours": true},
    {"key": "ats", "label": "ATS (k = 256)"},
    {"key": "zoommil", "label": "ZoomMIL"},
    {"key": "hdmil", "label": "HDMIL"},
    {"key": "admil", "label": "ADMIL (k = 256)"},
    {"key": "eagle", "label": "EAGLE (k = 256)"},
    {"key": "lrmil", "label": "LRMIL"},
    {"key": "full", "label": "Full bag (ABMIL)", "reference": true},
    {"key": "thumbcnn", "label": "Thumbnail CNN"}
  ],
  "devices": {
    "gpu": {
      "label": "GPU (one A100)",
      "description": "Median wall-clock seconds per slide, from the slide file to the prediction, on one NVIDIA A100 (40 GB) with three CPU cores, over 30 test slides of fold 0.",
      "speed": 1
    },
    "cpu": {
      "label": "CPU (three cores)",
      "description": "Median wall-clock seconds per slide without a GPU, on three cores of an Intel Xeon Silver 4214R, in float32, over 5 test slides.",
      "speed": 600
    }
  },
  "dataset": {
    "label": "TCGA-BRCA ER",
    "task": "ER status from H&E",
    "auroc_source": "Mean test AUROC over ten folds: Table 1 of the submission, and Table 2 for Ixtli at k = 4.",
    "auroc": {"ixtli256": 0.901, "ixtli4": 0.871, "ats": 0.88, "zoommil": 0.891, "hdmil": 0.859, "admil": 0.876, "eagle": 0.872, "lrmil": 0.894, "full": 0.9, "thumbcnn": 0.646},
    "mb_source": "Megabytes read per TCGA-BRCA ER slide: Table 1 of the submission.",
    "mb": {"ixtli256": 27.5, "ixtli4": 4.95, "ats": 27.5, "zoommil": 143, "hdmil": 612, "admil": 751, "eagle": 751, "lrmil": 142, "full": 751, "thumbcnn": 4.59},
    "mb_estimated": {"ixtli4": "Ixtli at k = 4 is not in Table 1. Its megabytes are estimated as the thumbnail (4.59 MB, the Thumbnail row) plus 4/256 of the 23.0 MB that 256 tiles take (the Random tiles row)."},
    "times": {
      "gpu": {
        "source": "Fig. 4 (totals) and Fig. E.1 (median of each stage) of the submission.",
        "methods": {
          "ixtli256": {"total": 8.55, "stages": {"open": 0.262, "thumbnail": 0.563, "lowres": 0, "selector": 0.018, "tile_read": 6.31, "encoder": 1.28, "aggregator": 0.001}},
          "ixtli4": {"total": 0.986, "stages": {"open": 0.075, "thumbnail": 0.462, "lowres": 0, "selector": 0.013, "tile_read": 0.208, "encoder": 0.038, "aggregator": 0.001}},
          "ats": {"total": 8.33, "stages": {"open": 0.061, "thumbnail": 0.583, "lowres": 0, "selector": 0.037, "tile_read": 6.0, "encoder": 1.26, "aggregator": 0.001}},
          "zoommil": {"total": 35.7, "stages": {"open": 0.059, "thumbnail": 0, "lowres": 0, "selector": 0, "tile_read": 27.0, "encoder": 8.65, "aggregator": 0.004}},
          "hdmil": {"total": 43.0, "stages": {"open": 0.072, "thumbnail": 0, "lowres": 2.18, "selector": 0.75, "tile_read": 25.4, "encoder": 12.6, "aggregator": 0.002}},
          "admil": {"total": 120, "stages": {"open": 0.061, "thumbnail": 0, "lowres": 0, "selector": 5.52, "tile_read": 112, "encoder": 1.24, "aggregator": 0.001}},
          "eagle": {"total": 159, "stages": {"open": 0.318, "thumbnail": 0, "lowres": 0, "selector": 24.0, "tile_read": 134, "encoder": 1.23, "aggregator": 0}},
          "lrmil": {"total": 50.7},
          "full": {"total": 185, "stages": {"open": 0.231, "thumbnail": 0, "lowres": 0, "selector": 0, "tile_read": 94.7, "encoder": 86.2, "aggregator": 0.002}},
          "thumbcnn": {"total": 0.636, "stages": {"open": 0.072, "thumbnail": 0.519, "lowres": 0, "selector": 0, "tile_read": 0, "encoder": 0, "aggregator": 0.008}}
        }
      },
      "cpu": {
        "source": "Fig. 4 of the submission.",
        "methods": {
          "ixtli256": {"total": 1267},
          "ats": {"total": 1302},
          "zoommil": {"total": 8505},
          "hdmil": {"total": 12397},
          "admil": {"total": 1675},
          "eagle": {"total": 3326},
          "lrmil": {"total": 21294},
          "full": {"total": 82509}
        }
      }
    }
  }
};
