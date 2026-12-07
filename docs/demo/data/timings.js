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
  "datasets": [
    {
      "key": "brca",
      "label": "TCGA-BRCA ER",
      "task": "ER status from H&E",
      "precision": "exact",
      "auroc_source": "Table 1 of the submission: mean test AUROC over ten folds.",
      "auroc": {
        "ixtli256": 0.901, "ixtli4": null, "ats": 0.880, "zoommil": 0.891, "hdmil": 0.859,
        "admil": 0.876, "eagle": 0.872, "lrmil": 0.894, "full": 0.900, "thumbcnn": 0.646
      },
      "times": {
        "gpu": {
          "source": "Fig. 4 (totals) and Fig. E.1 (median of each stage) of the submission.",
          "methods": {
            "ixtli256": {"total": 8.55, "stages": {"open": 0.262, "thumbnail": 0.563, "lowres": 0, "selector": 0.018, "tile_read": 6.31, "encoder": 1.28, "aggregator": 0.001}},
            "ixtli4": {"total": 0.986, "stages": {"open": 0.075, "thumbnail": 0.462, "lowres": 0, "selector": 0.013, "tile_read": 0.208, "encoder": 0.038, "aggregator": 0.001}},
            "ats": {"total": 8.33, "stages": {"open": 0.061, "thumbnail": 0.583, "lowres": 0, "selector": 0.037, "tile_read": 6.00, "encoder": 1.26, "aggregator": 0.001}},
            "zoommil": {"total": 35.7, "stages": {"open": 0.059, "thumbnail": 0, "lowres": 0, "selector": 0, "tile_read": 27.0, "encoder": 8.65, "aggregator": 0.004}},
            "hdmil": {"total": 43.0, "stages": {"open": 0.072, "thumbnail": 0, "lowres": 2.18, "selector": 0.750, "tile_read": 25.4, "encoder": 12.6, "aggregator": 0.002}},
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
    },
    {
      "key": "rcc",
      "label": "TCGA-RCC",
      "task": "Renal cell carcinoma subtyping",
      "precision": "rounded",
      "auroc_source": "Table 1 of the submission: mean test AUROC over ten folds.",
      "auroc": {
        "ixtli256": 0.989, "ixtli4": null, "ats": 0.983, "zoommil": 0.994, "hdmil": 0.989,
        "admil": 0.989, "eagle": 0.979, "lrmil": 0.990, "full": 0.988, "thumbcnn": 0.956
      },
      "times": {
        "gpu": {
          "source": "Fig. E.1 of the submission, rounded as printed there.",
          "methods": {
            "ixtli256": {"total": 16}, "ixtli4": {"total": 1.2}, "ats": {"total": 14},
            "zoommil": {"total": 52}, "hdmil": {"total": 58}, "admil": {"total": 179},
            "eagle": {"total": 181}, "full": {"total": 201}, "thumbcnn": {"total": 0.8}
          }
        }
      }
    },
    {
      "key": "cam17",
      "label": "CAMELYON17",
      "task": "Lymph-node metastasis detection",
      "precision": "rounded",
      "auroc_source": "Table 1 of the submission: mean test AUROC over ten folds.",
      "auroc": {
        "ixtli256": 0.899, "ixtli4": null, "ats": 0.801, "zoommil": 0.946, "hdmil": 0.945,
        "admil": 0.922, "eagle": 0.841, "lrmil": 0.911, "full": 0.963, "thumbcnn": 0.649
      },
      "times": {
        "gpu": {
          "source": "Fig. E.1 of the submission, rounded as printed there.",
          "methods": {
            "ixtli256": {"total": 11}, "ixtli4": {"total": 0.5}, "ats": {"total": 6.9},
            "zoommil": {"total": 17}, "hdmil": {"total": 17}, "admil": {"total": 39},
            "eagle": {"total": 40}, "full": {"total": 58}, "thumbcnn": {"total": 0.1}
          }
        }
      }
    }
  ]
};
