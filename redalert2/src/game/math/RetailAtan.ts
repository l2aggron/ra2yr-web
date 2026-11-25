import { X87Chop } from "@/game/math/X87Chop";

/**
 * Retail's table arctangent, `Math::CalcAngle` 0x4CAE30 (ReSource asm 354286-354365): the
 * atan2 behind every facing that gamemd.exe derives from two coordinates.
 *
 * It is coarse on purpose. The ratio |y / x| is divided by `flt_8650B8` and truncated to
 * an index into `flt_8610B4`, 4097 float32 entries that reach a ratio of about 100; a
 * larger ratio reads as pi/2. A ratio of exactly 1 lands on entry 40, 0.7735 rad, which is
 * 44.32 degrees and not 45. The quadrant comes from the signs: pi - a for a negative x,
 * then -a for a negative y.
 *
 * The table is not a clean arctangent of its index (it is off by up to 1.6e-6), so it is
 * stored as the exe holds it: the 16388 bytes at .data file offset 0x4610B4, base64,
 * little endian. The test pins its FNV-1a hash, 0x5e1d071c.
 */

/** flt_8650B8: the ratio covered by one table step. */
const RATIO_STEP = 0.024413354694843292;
/** flt_7E897C: pi/2 as a float32. */
const HALF_PI_FLOAT = 1.5707963705062866;
/** dbl_7E44D0. */
const PI = 3.141592653589793;
const TABLE_SIZE = 4097;

const TABLE_BASE64 = [
    "AAAAAFj0xzzj1Uc9crqVPbFcxz0Xw/g9vO8UPhNSLT4IgkU+Y3ldPkwydT6lU4Y+qemRPt5YnT4rn6g+rLqzPrapvj7Task+xPzT",
    "Pn5e3j4oj+g+Fo7yPs9a/D5/+gI/Pa4HP59IDD+zyRA/ljEVP3SAGT+Fth0/DdQhP1jZJT+9xik/mZwtP1JbMT9PAzU/AJU4P9YQ",
    "PD9Gdz8/yMhCP9IFRj/gLkk/a0RMP+1GTz/gNlI/uxRVP/jgVz8MnFo/bEZdP4rgXz/YamI/xeVkP71RZz8rr2k/df5rPwNAbj83",
    "dHA/cJtyPw62dD9sxHY/48Z4P8m9ej9yqXw/MYp+PykwgD8TFoE/+/aBPwXTgj9UqoM/Cn2EP0lLhT8vFYY/3dqGP3Cchz8FWog/",
    "uBOJP6TJiT/le4o/kyqLP8fViz+ZfYw/ISKNP3TDjT+pYY4/1fyOPwyVjz9iKpA/67yQP7hMkT/b2ZE/Z2SSP2zskj/6cZM/IfWT",
    "P/J1lD959JQ/x3CVP+nqlT/sYpY/39iWP81Mlz/Dvpc/zS6YP/ecmD9MCZk/13OZP6PcmT+6Q5o/JqmaP/EMmz8lb5s/ys+bP+su",
    "nD+OjJw/vuicP4JDnT/inJ0/5vSdP5VLnj/3oJ4/E/WeP/FHnz+VmZ8/CeqfP1E5oD90h6A/eNSgP2IgoT86a6E/BLWhP8b9oT+F",
    "RaI/R4yiPw/Soj/kFqM/ylqjP8adoz/d36M/EiGkP2phpD/poKQ/lN+kP28dpT99WqU/wpalP0PSpT8BDaY/A0emP0qApj/auKY/",
    "tvCmP+Inpz9hXqc/NpSnP2PJpz/t/ac/1TGoPx9lqD/Nl6g/48moP2H7qD9NLKk/plypP3GMqT+wu6k/ZeqpP5EYqj85Rqo/XXOq",
    "PwCgqj8jzKo/yveqP/Yiqz+pTas/5XerP6yhqz8Ay6s/4vOrP1UcrD9ZRKw/8musPyCTrD/luaw/Q+CsPzsGrT/PK60/AFGtP9B1",
    "rT9Bmq0/U76tPwnirT9iBa4/YiiuPwlLrj9Zba4/Uo+uP/awrj9G0q4/RPOuP/ATrz9MNK8/WVSvPxh0rz+Kk68/sLKvP4zRrz8d",
    "8K8/Zg6wP2cssD8iSrA/lmewP8aEsD+yobA/Wr6wP8HasD/m9rA/yxKxP3AusT/XSbE/AGWxP+x/sT+bmrE/D7WxP0jPsT9H6bE/",
    "DQOyP5scsj/wNbI/D0+yP/dnsj+pgLI/JpmyP2+xsj+EybI/ZuGyPxb5sj+UELM/4CezP/w+sz/nVbM/o2yzPzCDsz+PmbM/wK+z",
    "P8TFsz+b27M/RvGzP8UGtD8YHLQ/QTG0P0BGtD8WW7Q/wm+0P0WEtD+gmLQ/06y0P97AtD/D1LQ/gei0Pxr8tD+MD7U/2SK1PwI2",
    "tT8GSbU/5lu1P6JutT88gbU/spO1PwamtT84uLU/SMq1PzfctT8E7rU/sf+1Pz4Rtj+rIrY/+DO2PyZFtj81VrY/JWe2P/d3tj+r",
    "iLY/QZm2P7qptj8WurY/Vcq2P3jatj9+6rY/aPq2PzcKtz/qGbc/gym3PwA5tz9jSLc/rFe3P9pmtz/vdbc/6oS3P8yTtz+Worc/",
    "RrG3P96/tz9dzrc/xNy3PxTrtz9M+bc/bQe4P3YVuD9pI7g/RTG4Pwo/uD+5TLg/Ulq4P9VnuD9Cdbg/moK4P92PuD8Lnbg/JKq4",
    "Pyi3uD8XxLg/89C4P7rduD9t6rg/Dfe4P5kDuT8RELk/dxy5P8kouT8INbk/NUG5P09NuT9XWbk/TGW5PzBxuT8Bfbk/wYi5P2+U",
    "uT8MoLk/mKu5PxK3uT98wrk/1M25PxzZuT9T5Lk/eu+5P5H6uT+XBbo/jhC6P3Qbuj9LJro/EjG6P8o7uj9zRro/DFG6P5Zbuj8R",
    "Zro/fnC6P9t6uj8rhbo/a4+6P52Zuj/Bo7o/1626P9+3uj/Zwbo/xcu6P6TVuj9137o/OOm6P+/yuj+X/Lo/Mwa7P8IPuz9EGbs/",
    "uSK7PyEsuz99Nbs/zD67Pw9Iuz9FUbs/b1q7P41juz+fbLs/pXW7P59+uz+Nh7s/cJC7P0eZuz8Tors/06q7P4izuz8xvLs/0MS7",
    "P2PNuz/r1bs/ad67P9vmuz9D77s/oPe7P/P/uz87CLw/eBC8P6sYvD/UILw/8yi8PwgxvD8SObw/E0G8PwlJvD/2ULw/2Vi8P7Jg",
    "vD+CaLw/SHC8PwV4vD+4f7w/Yoe8PwKPvD+Zlrw/J568P6ylvD8orbw/m7S8PwW8vD9nw7w/v8q8Pw/SvD9W2bw/lOC8P8rnvD/4",
    "7rw/Hfa8Pzn9vD9NBL0/WQu9P10SvT9ZGb0/TSC9PzgnvT8cLr0/9zS9P8s7vT+XQr0/W0m9PxhQvT/MVr0/el29Px9kvT+9ar0/",
    "VHG9P+N3vT9rfr0/64S9P2SLvT/Wkb0/QZi9P6WevT8Cpb0/V6u9P6axvT/tt70/Lr69P2jEvT+byr0/x9C9P+3WvT8M3b0/JOO9",
    "PzXpvT9A770/RfW9P0P7vT87Ab4/LAe+PxcNvj/7Er4/2Ri+P7Eevj+DJL4/Tyq+PxQwvj/UNb4/jTu+P0FBvj/uRr4/lUy+PzdS",
    "vj/TV74/aF2+P/livj+DaL4/B26+P4Zzvj8Aeb4/c36+P+GDvj9Kib4/rY6+PwqUvj9imb4/tZ6+PwKkvj9Kqb4/jK6+P8mzvj8B",
    "ub4/NL6+P2HDvj+KyL4/rc2+P8vSvj/k174/+Ny+Pwbivj8Q574/Fey+PxXxvj8Q9r4/B/u+P/j/vj/kBL8/zAm/P68Ovz+NE78/",
    "Zxi/Pzsdvz8LIr8/1ya/P54rvz9gML8/HjW/P9c5vz+MPr8/PEO/P+dHvz+PTL8/MlG/P9BVvz9qWr8/AF+/P5Fjvz8faL8/p2y/",
    "Pyxxvz+tdb8/KXq/P6F+vz8Vg78/hYe/P/CLvz9YkL8/u5S/PxuZvz92nb8/zqG/PyGmvz9xqr8/vK6/PwSzvz9It78/iLu/P8S/",
    "vz/8w78/Mci/P2HMvz+O0L8/t9S/P93Yvz/+3L8/HOG/Pzflvz9N6b8/YO2/P3Dxvz989b8/hPm/P4j9vz+KAcA/hwXAP4EJwD94",
    "DcA/axHAP1sVwD9HGcA/MB3APxUhwD/3JMA/1ijAP7IswD+KMMA/XjTAPzA4wD/+O8A/yT/AP5BDwD9VR8A/FkvAP9ROwD+PUsA/",
    "RlbAP/tZwD+sXcA/WmHAPwVlwD+taMA/UmzAP/RvwD+Tc8A/L3fAP8h6wD9dfsA/8IHAP4CFwD8NicA/l4zAPx6QwD+ik8A/I5fA",
    "P6GawD8dnsA/laHAPwulwD9+qMA/7qvAP1uvwD/GssA/LrbAP5O5wD/1vMA/VMDAP7HDwD8Lx8A/YsrAP7fNwD8J0cA/WNTAP6XX",
    "wD/v2sA/Nt7AP3vhwD+95MA//efAPzrrwD907sA/rPHAP+H0wD8U+MA/RPvAP3L+wD+eAcE/xgTBP+0HwT8RC8E/Mg7BP1ERwT9u",
    "FME/iBfBP58awT+1HcE/yCDBP9gjwT/nJsE/8inBP/wswT8DMME/CDPBPws2wT8LOcE/CTzBPwQ/wT/+QcE/9UTBP+pHwT/dSsE/",
    "zU3BP7tQwT+nU8E/kVbBP3lZwT9eXME/Ql/BPyNiwT8CZcE/32fBP7lqwT+SbcE/aXDBPz1zwT8PdsE/33jBP657wT96fsE/RIHB",
    "PwuEwT/RhsE/lYnBP1eMwT8Xj8E/1ZHBP5GUwT9Kl8E/AprBP7icwT9sn8E/HqLBP86kwT98p8E/KKrBP9KswT97r8E/IbLBP8a0",
    "wT9ot8E/CbrBP6i8wT9Fv8E/4MHBP3nEwT8Rx8E/psnBPzrMwT/MzsE/XNHBP+rTwT931sE/AtnBP4rbwT8S3sE/l+DBPxvjwT+c",
    "5cE/HejBP5vqwT8Y7cE/k+/BPwzywT+D9ME/+fbBP235wT/g+8E/UP7BP78Awj8tA8I/mAXCPwIIwj9rCsI/0QzCPzcPwj+aEcI/",
    "/BPCP1wWwj+7GMI/GBvCP3Mdwj/NH8I/JSLCP3wkwj/RJsI/JCnCP3Yrwj/HLcI/FTDCP2Mywj+uNMI/+TbCP0E5wj+IO8I/zj3C",
    "PxJAwj9VQsI/lkTCP9ZGwj8UScI/UUvCP4xNwj/FT8I//lHCPzVUwj9qVsI/nljCP9Bawj8BXcI/MV/CP19hwj+MY8I/t2XCP+Fn",
    "wj8KasI/MWzCP1duwj97cMI/nnLCP8B0wj/gdsI//3jCPx17wj85fcI/VH/CP22Bwj+Fg8I/nIXCP7GHwj/GicI/2IvCP+qNwj/6",
    "j8I/CZLCPxeUwj8jlsI/LpjCPziawj9AnMI/R57CP02gwj9SosI/VaTCP1emwj9YqMI/WKrCP1aswj9TrsI/T7DCP0qywj9DtMI/",
    "O7bCPzK4wj8ousI/HbzCPxC+wj8CwMI/88HCP+PDwj/SxcI/v8fCP6vJwj+Wy8I/gM3CP2nPwj9Q0cI/N9PCPxzVwj8A18I/49jC",
    "P8Xawj+l3MI/hd7CP2Pgwj9B4sI/HeTCP/jlwj/S58I/qunCP4Lrwj9Z7cI/Lu/CPwPxwj/W8sI/qPTCP3n2wj9J+MI/GPrCP+b7",
    "wj+z/cI/f//CP0oBwz8TA8M/3ATDP6QGwz9qCMM/MArDP/QLwz+3DcM/eg/DPzsRwz/7EsM/uxTDP3kWwz82GMM/8xnDP64bwz9o",
    "HcM/IR/DP9kgwz+RIsM/RyTDP/wlwz+xJ8M/ZCnDPxYrwz/ILMM/eC7DPycwwz/WMcM/gzPDPzA1wz/bNsM/hjjDPzA6wz/YO8M/",
    "gD3DPyc/wz/NQMM/ckLDPxZEwz+5RcM/W0fDP/1Iwz+dSsM/PUzDP9tNwz95T8M/FVHDP7FSwz9MVMM/5lXDP39Xwz8YWcM/r1rD",
    "P0Vcwz/bXcM/cF/DPwRhwz+XYsM/KWTDP7plwz9KZ8M/2mjDP2hqwz/2a8M/g23DPw9vwz+acMM/JXLDP65zwz83dcM/v3bDP0Z4",
    "wz/MecM/UnvDP9Z8wz9afsM/3X/DP1+Bwz/ggsM/YYTDP+CFwz9fh8M/3YjDP1qKwz/Xi8M/Uo3DP82Owz9HkMM/wJHDPzmTwz+x",
    "lMM/J5bDP52Xwz8TmcM/h5rDP/ubwz9uncM/4J7DP1Kgwz/DocM/MqPDP6Kkwz8QpsM/fqfDP+uowz9XqsM/wqvDPy2twz+XrsM/",
    "ALDDP2ixwz/QssM/N7TDP521wz8Dt8M/aLjDP8y5wz8vu8M/krzDP/S9wz9Vv8M/tcDDPxXCwz90w8M/0sTDPzDGwz+Nx8M/6cjD",
    "P0XKwz+fy8M/+szDP1POwz+sz8M/BNHDP1vSwz+y08M/CNXDP13Wwz+y18M/BtnDP1nawz+s28M//tzDP0/ewz+g38M/8ODDPz/i",
    "wz+N48M/2+TDPynmwz9158M/wejDPw3qwz9X68M/ouzDP+vtwz8078M/fPDDP8Pxwz8K88M/UPTDP5b1wz/b9sM/H/jDP2P5wz+m",
    "+sM/6PvDPyr9wz9r/sM/rP/DP+wAxD8rAsQ/agPEP6gExD/mBcQ/IgfEP18IxD+aCcQ/1QrEPxAMxD9KDcQ/gw7EP7wPxD/0EMQ/",
    "KxLEP2ITxD+YFMQ/zhXEPwMXxD84GMQ/bBnEP58axD/SG8Q/BB3EPzYexD9nH8Q/lyDEP8chxD/3IsQ/JSTEP1QlxD+BJsQ/rifE",
    "P9soxD8HKsQ/MivEP10sxD+HLcQ/sS7EP9ovxD8DMcQ/KzLEP1MzxD96NMQ/oDXEP8Y2xD/rN8Q/EDnEPzQ6xD9YO8Q/ezzEP549",
    "xD/APsQ/4j/EPwNBxD8jQsQ/Q0PEP2NExD+CRcQ/oEbEP75HxD/bSMQ/+EnEPxVLxD8wTMQ/TE3EP2dOxD+BT8Q/m1DEP7RRxD/N",
    "UsQ/5VPEP/1UxD8UVsQ/K1fEP0FYxD9XWcQ/bFrEP4FbxD+VXMQ/qV3EP7xexD/PX8Q/4WDEP/NhxD8EY8Q/FWTEPyVlxD81ZsQ/",
    "RWfEP1RoxD9iacQ/cGrEP31rxD+KbMQ/l23EP6NuxD+ub8Q/uXDEP8RxxD/OcsQ/2HPEP+F0xD/qdcQ/8nbEP/p3xD8BecQ/CHrE",
    "Pw97xD8VfMQ/Gn3EPx9+xD8kf8Q/KIDEPyyBxD8vgsQ/MoPEPzSExD82hcQ/OIbEPzmHxD85iMQ/OYnEPzmKxD84i8Q/N4zEPzaN",
    "xD8zjsQ/MY/EPy6QxD8rkcQ/J5LEPyOTxD8elMQ/GZXEPxOWxD8Nl8Q/B5jEPwCZxD/5mcQ/8ZrEP+mbxD/hnMQ/2J3EP8+exD/F",
    "n8Q/u6DEP7ChxD+losQ/mqPEP46kxD+CpcQ/dabEP2inxD9bqMQ/TanEPz+qxD8wq8Q/IazEPxKtxD8CrsQ/8a7EP+GvxD/QsMQ/",
    "vrHEP6yyxD+as8Q/h7TEP3S1xD9htsQ/TbfEPzm4xD8kucQ/D7rEP/q6xD/ku8Q/zrzEP7e9xD+hvsQ/ib/EP3LAxD9ZwcQ/QcLE",
    "PyjDxD8PxMQ/9cTEP9vFxD/BxsQ/psfEP4vIxD9wycQ/VMrEPzjLxD8bzMQ//szEP+HNxD/DzsQ/pc/EP4fQxD9o0cQ/SdLEPynT",
    "xD8J1MQ/6dTEP8nVxD+o1sQ/htfEP2XYxD9D2cQ/INrEP/7axD/a28Q/t9zEP5PdxD9v3sQ/S9/EPybgxD8B4cQ/2+HEP7XixD+P",
    "48Q/aOTEP0HlxD8a5sQ/8ubEP8rnxD+i6MQ/eenEP1DqxD8n68Q//evEP9PsxD+p7cQ/fu7EP1PvxD8o8MQ//PDEP9DxxD+k8sQ/",
    "d/PEP0r0xD8d9cQ/7/XEP8H2xD+T98Q/ZPjEPzX5xD8G+sQ/1vrEP6b7xD92/MQ/Rv3EPxX+xD/j/sQ/sv/EP4AAxT9OAcU/GwLF",
    "P+gCxT+1A8U/ggTFP04FxT8aBsU/5QbFP7EHxT98CMU/RgnFPxEKxT/bCsU/pAvFP24MxT83DcU/AA7FP8gOxT+QD8U/WBDFPyAR",
    "xT/nEcU/rhLFP3UTxT87FMU/ARXFP8cVxT+MFsU/URfFPxYYxT/bGMU/nxnFP2MaxT8nG8U/6hvFP60cxT9wHcU/Mh7FP/UexT+3",
    "H8U/eCDFPzohxT/7IcU/uyLFP3wjxT88JMU//CTFP7slxT97JsU/OifFP/gnxT+3KMU/dSnFPzMqxT/xKsU/rivFP2ssxT8oLcU/",
    "5C3FP6AuxT9cL8U/GDDFP9MwxT+PMcU/STLFPwQzxT++M8U/eDTFPzI1xT/rNcU/pTbFP143xT8WOMU/zzjFP4c5xT8+OsU/9jrF",
    "P607xT9kPMU/Gz3FP9I9xT+IPsU/Pj/FP/Q/xT+pQMU/XkHFPxNCxT/IQsU/fEPFPzBExT/kRMU/mEXFP0tGxT/+RsU/sUfFP2RI",
    "xT8WScU/yEnFP3pKxT8rS8U/3UvFP45MxT8+TcU/703FP59OxT9PT8U//0/FP69QxT9eUcU/DVLFP7xSxT9qU8U/GFTFP8ZUxT90",
    "VcU/IlbFP89WxT98V8U/KVjFP9VYxT+CWcU/LlrFP9paxT+FW8U/MVzFP9xcxT+HXcU/MV7FP9texT+GX8U/MGDFP9lgxT+DYcU/",
    "LGLFP9VixT99Y8U/JmTFP85kxT92ZcU/HmbFP8VmxT9tZ8U/FGjFP7toxT9hacU/CGrFP65qxT9Ua8U/+WvFP59sxT9EbcU/6W3F",
    "P45uxT8yb8U/12/FP3twxT8fccU/wnHFP2ZyxT8Jc8U/rHPFP050xT/xdMU/k3XFPzV2xT/XdsU/eXfFPxp4xT+7eMU/XHnFP/15",
    "xT+desU/PnvFP957xT9+fMU/HX3FP719xT9cfsU/+37FP5p/xT84gMU/14DFP3WBxT8TgsU/sILFP06DxT/rg8U/iITFPyWFxT/C",
    "hcU/XobFP/qGxT+Wh8U/MojFP86IxT9picU/BIrFP5+KxT86i8U/1IvFP2+MxT8JjcU/o43FPz2OxT/WjsU/b4/FPwmQxT+hkMU/",
    "OpHFP9ORxT9rksU/A5PFP5uTxT8zlMU/ypTFP2GVxT/4lcU/j5bFPyaXxT+8l8U/U5jFP+mYxT9/mcU/FJrFP6qaxT8/m8U/1JvF",
    "P2mcxT/+nMU/kp3FPyeexT+7nsU/T5/FP+KfxT92oMU/CaHFP52hxT8vosU/wqLFP1WjxT/no8U/eaTFPwulxT+dpcU/L6bFP8Cm",
    "xT9Sp8U/46fFP3OoxT8EqcU/lanFPyWqxT+1qsU/RavFP9WrxT9krMU/9KzFP4OtxT8SrsU/oa7FPy+vxT++r8U/TLDFP9qwxT9o",
    "scU/9rHFP4OyxT8Rs8U/nrPFPyu0xT+4tMU/RLXFP9G1xT9dtsU/6bbFP3W3xT8BuMU/jLjFPxi5xT+jucU/LrrFP7m6xT9Eu8U/",
    "zrvFP1i8xT/jvMU/bb3FP/a9xT+AvsU/Cb/FP5O/xT8cwMU/pcDFPy7BxT+2wcU/P8LFP8fCxT9Pw8U/18PFP1/ExT/mxMU/bcXF",
    "P/XFxT98xsU/A8fFP4nHxT8QyMU/lsjFPx3JxT+jycU/KMrFP67KxT80y8U/ucvFPz7MxT/DzMU/SM3FP83NxT9RzsU/1s7FP1rP",
    "xT/ez8U/YtDFP+bQxT9p0cU/7dHFP3DSxT/z0sU/dtPFP/nTxT971MU//tTFP4DVxT8C1sU/hNbFPwbXxT+I18U/CdjFP4rYxT8M",
    "2cU/jdnFPw3axT+O2sU/D9vFP4/bxT8P3MU/j9zFPw/dxT+P3cU/Dt7FP47exT8N38U/jN/FPwvgxT+K4MU/CeHFP4fhxT8G4sU/",
    "hOLFPwLjxT+A48U//uPFP3vkxT/55MU/duXFP/PlxT9w5sU/7ebFP2rnxT/m58U/YujFP9/oxT9b6cU/1+nFP1PqxT/O6sU/SuvF",
    "P8XrxT9A7MU/u+zFPzbtxT+x7cU/LO7FP6buxT8g78U/m+/FPxXwxT+O8MU/CPHFP4LxxT/78cU/dfLFP+7yxT9n88U/4PPFP1j0",
    "xT/R9MU/SfXFP8L1xT869sU/svbFPyr3xT+h98U/GfjFP5H4xT8I+cU/f/nFP/b5xT9t+sU/5PrFP1r7xT/R+8U/R/zFP738xT8z",
    "/cU/qf3FPx/+xT+V/sU/Cv/FP4D/xT/1/8U/agDGP98Axj9UAcY/yAHGPz0Cxj+xAsY/JgPGP5oDxj8OBMY/ggTGP/UExj9pBcY/",
    "3QXGP1AGxj/DBsY/NgfGP6kHxj8cCMY/jwjGPwEJxj9zCcY/5gnGP1gKxj/KCsY/PAvGP64Lxj8fDMY/kQzGPwINxj9zDcY/5A3G",
    "P1UOxj/GDsY/Nw/GP6cPxj8YEMY/iBDGP/gQxj9pEcY/2BHGP0gSxj+4EsY/KBPGP5cTxj8GFMY/dRTGP+UUxj9TFcY/whXGPzEW",
    "xj+fFsY/DhfGP3wXxj/qF8Y/WBjGP8YYxj80GcY/ohnGPw8axj99GsY/6hrGP1cbxj/EG8Y/MRzGP54cxj8LHcY/dx3GP+Qdxj9Q",
    "HsY/vB7GPygfxj+UH8Y/ACDGP2wgxj/YIMY/QyHGP64hxj8aIsY/hSLGP/Aixj9bI8Y/xSPGPzAkxj+bJMY/BSXGP28lxj/ZJcY/",
    "RCbGP60mxj8XJ8Y/gSfGP+snxj9UKMY/vSjGPycpxj+QKcY/+SnGP2Iqxj/KKsY/MyvGP5wrxj8ELMY/bCzGP9Usxj89LcY/pS3G",
    "Pwwuxj90LsY/3C7GP0Mvxj+rL8Y/EjDGP3kwxj/gMMY/RzHGP64xxj8VMsY/ezLGP+Iyxj9IM8Y/rjPGPxU0xj97NMY/4TTGP0Y1",
    "xj+sNcY/EjbGP3c2xj/dNsY/QjfGP6c3xj8MOMY/cTjGP9Y4xj87OcY/nznGPwQ6xj9oOsY/zDrGPzE7xj+VO8Y/+TvGP108xj/A",
    "PMY/JD3GP4c9xj/rPcY/Tj7GP7E+xj8VP8Y/eD/GP9o/xj89QMY/oEDGPwNBxj9lQcY/x0HGPypCxj+MQsY/7kLGP1BDxj+yQ8Y/",
    "E0TGP3VExj/XRMY/OEXGP5lFxj/7RcY/XEbGP71Gxj8eR8Y/fkfGP99Hxj9ASMY/oEjGPwFJxj9hScY/wUnGPyFKxj+BSsY/4UrG",
    "P0FLxj+hS8Y/AEzGP2BMxj+/TMY/Hk3GP31Nxj/dTcY/PE7GP5pOxj/5TsY/WE/GP7dPxj8VUMY/c1DGP9JQxj8wUcY/jlHGP+xR",
    "xj9KUsY/qFLGPwVTxj9jU8Y/wFPGPx5Uxj97VMY/2FTGPzZVxj+TVcY/71XGP0xWxj+pVsY/BlfGP2JXxj+/V8Y/G1jGP3dYxj/T",
    "WMY/L1nGP4tZxj/nWcY/Q1rGP59axj/6WsY/VlvGP7Fbxj8NXMY/aFzGP8Ncxj8eXcY/eV3GP9Rdxj8uXsY/iV7GP+Rexj8+X8Y/",
    "mF/GP/Nfxj9NYMY/p2DGPwFhxj9bYcY/tWHGPw5ixj9oYsY/wmLGPxtjxj90Y8Y/zmPGPydkxj+AZMY/2WTGPzJlxj+LZcY/42XG",
    "Pzxmxj+VZsY/7WbGP0Vnxj+eZ8Y/9mfGP05oxj+maMY//mjGP1Zpxj+tacY/BWrGP11qxj+0asY/DGvGP2Nrxj+6a8Y/EWzGP2hs",
    "xj+/bMY/Fm3GP21txj/DbcY/Gm7GP3Fuxj/HbsY/HW/GP3Rvxj/Kb8Y/IHDGP3Zwxj/McMY/InHGP3dxxj/NccY/I3LGP3hyxj/N",
    "csY/I3PGP3hzxj/Nc8Y/InTGP3d0xj/MdMY/IXXGP3Z1xj/KdcY/H3bGP3N2xj/IdsY/HHfGP3B3xj/Ed8Y/GHjGP2x4xj/AeMY/",
    "FHnGP2h5xj+7ecY/D3rGP2J6xj+2esY/CXvGP1x7xj+ve8Y/AnzGP1V8xj+ofMY/+3zGP059xj+gfcY/833GP0Z+xj+YfsY/6n7G",
    "Pz1/xj+Pf8Y/4X/GPzOAxj+FgMY/14DGPyiBxj96gcY/zIHGPx2Cxj9vgsY/wILGPxGDxj9jg8Y/tIPGPwWExj9WhMY/p4TGP/eE",
    "xj9IhcY/mYXGP+mFxj86hsY/iobGP9uGxj8rh8Y/e4fGP8uHxj8biMY/a4jGP7uIxj8LicY/W4nGP6qJxj/6icY/SYrGP5mKxj/o",
    "isY/OIvGP4eLxj/Wi8Y/JYzGP3SMxj/DjMY/Eo3GP2CNxj+vjcY//o3GP0yOxj+bjsY/6Y7GPzePxj+Fj8Y/1I/GPyKQxj9wkMY/",
    "vpDGPwuRxj9ZkcY/p5HGP/WRxj9CksY/kJLGP92Sxj8qk8Y/eJPGP8WTxj8SlMY/X5TGP6yUxj/5lMY/RpXGP5KVxj/flcY/LJbG",
    "P3iWxj/FlsY/EZfGP12Xxj+ql8Y/9pfGP0KYxj+OmMY/2pjGPyaZxj9ymcY/vZnGPwmaxj9VmsY/oJrGP+yaxj83m8Y/gpvGP86b",
    "xj8ZnMY/ZJzGP6+cxj/6nMY/RZ3GP5Cdxj/ancY/JZ7GP3Cexj+6nsY/BZ/GP0+fxj+Zn8Y/5J/GPy6gxj94oMY/wqDGPwyhxj9W",
    "ocY/oKHGP+qhxj8zosY/faLGP8eixj8Qo8Y/WqPGP6Ojxj/so8Y/NqTGP3+kxj/IpMY/EaXGP1qlxj+jpcY/7KXGPzSmxj99psY/",
    "xqbGPw6nxj9Xp8Y/n6fGP+inxj8wqMY/eKjGP8Coxj8IqcY/UanGP5ipxj/gqcY/KKrGP3Cqxj+4qsY//6rGP0erxj+Pq8Y/1qvG",
    "Px2sxj9lrMY/rKzGP/Osxj86rcY/ga3GP8itxj8PrsY/Vq7GP52uxj/krsY/Kq/GP3Gvxj+4r8Y//q/GP0Swxj+LsMY/0bDGPxex",
    "xj9escY/pLHGP+qxxj8wssY/drLGP7uyxj8Bs8Y/R7PGP42zxj/Ss8Y/GLTGP120xj+jtMY/6LTGPy21xj9ztcY/uLXGP/21xj9C",
    "tsY/h7bGP8y2xj8Rt8Y/VbfGP5q3xj/ft8Y/I7jGP2i4xj+suMY/8bjGPzW5xj96ucY/vrnGPwK6xj9GusY/irrGP866xj8Su8Y/",
    "VrvGP5q7xj/eu8Y/IbzGP2W8xj+ovMY/7LzGPy+9xj9zvcY/tr3GP/m9xj89vsY/gL7GP8O+xj8Gv8Y/Sb/GP4y/xj/Pv8Y/EsDG",
    "P1TAxj+XwMY/2sDGPxzBxj9fwcY/ocHGP+TBxj8mwsY/aMLGP6rCxj/twsY/L8PGP3HDxj+zw8Y/9cPGPzfExj94xMY/usTGP/zE",
    "xj8+xcY/f8XGP8HFxj8CxsY/RMbGP4XGxj/GxsY/B8fGP0nHxj+Kx8Y/y8fGPwzIxj9NyMY/jsjGP8/Ixj8PycY/UMnGP5HJxj/R",
    "ycY/EsrGP1PKxj+TysY/08rGPxTLxj9Uy8Y/lMvGP9TLxj8VzMY/VczGP5XMxj/VzMY/FM3GP1TNxj+UzcY/1M3GPxTOxj9TzsY/",
    "k87GP9LOxj8Sz8Y/Uc/GP5DPxj/Qz8Y/D9DGP07Qxj+N0MY/zNDGPwvRxj9K0cY/idHGP8jRxj8H0sY/RtLGP4XSxj/D0sY/AtPG",
    "P0DTxj9/08Y/vdPGP/zTxj861MY/eNTGP7fUxj/11MY/M9XGP3HVxj+v1cY/7dXGPyvWxj9p1sY/ptbGP+TWxj8i18Y/YNfGP53X",
    "xj/b18Y/GNjGP1bYxj+T2MY/0NjGPw7Zxj9L2cY/iNnGP8XZxj8C2sY/P9rGP3zaxj+52sY/9trGPzPbxj9w28Y/rNvGP+nbxj8m",
    "3MY/YtzGP5/cxj/b3MY/GN3GP1Tdxj+Q3cY/zd3GPwnexj9F3sY/gd7GP73exj/53sY/Nd/GP3Hfxj+t38Y/6d/GPyTgxj9g4MY/",
    "nODGP9fgxj8T4cY/T+HGP4rhxj/F4cY/AeLGPzzixj934sY/s+LGP+7ixj8p48Y/ZOPGP5/jxj/a48Y/FeTGP1Dkxj+L5MY/xeTG",
    "PwDlxj875cY/deXGP7Dlxj/q5cY/JebGP1/mxj+a5sY/1ObGPw7nxj9J58Y/g+fGP73nxj/358Y/MejGP2voxj+l6MY/3+jGPxnp",
    "xj9T6cY/jenGP8bpxj8A6sY/OurGP3Pqxj+t6sY/5urGPyDrxj9Z68Y/kuvGP8zrxj8F7MY/PuzGP3fsxj+w7MY/6ezGPyLtxj9b",
    "7cY/lO3GP83txj8G7sY/P+7GP3juxj+w7sY/6e7GPyLvxj9a78Y/k+/GP8vvxj8D8MY/PPDGP3Twxj+s8MY/5fDGPx3xxj9V8cY/",
    "jfHGP8Xxxj/98cY/NfLGP23yxj+l8sY/3fLGPxXzxj9M88Y/hPPGP7zzxj/z88Y/K/TGP2L0xj+a9MY/0fTGPwn1xj9A9cY/d/XG",
    "P6/1xj/m9cY/HfbGP1T2xj+L9sY/wvbGP/n2xj8w98Y/Z/fGP573xj/V98Y/C/jGP0L4xj95+MY/r/jGP+b4xj8d+cY/U/nGP4r5",
    "xj/A+cY/9vnGPy36xj9j+sY/mfrGP8/6xj8G+8Y/PPvGP3L7xj+o+8Y/3vvGPxT8xj9K/MY/f/zGP7X8xj/r/MY/If3GP1b9xj+M",
    "/cY/wv3GP/f9xj8t/sY/Yv7GP5j+xj/N/sY/Av/GPzj/xj9t/8Y/ov/GP9f/xj8NAMc/QgDHP3cAxz+sAMc/4QDHPxYBxz9LAcc/",
    "fwHHP7QBxz/pAcc/HgLHP1ICxz+HAsc/vALHP/ACxz8lA8c/WQPHP44Dxz/CA8c/9gPHPysExz9fBMc/kwTHP8cExz/8BMc/MAXH",
    "P2QFxz+YBcc/zAXHPwAGxz80Bsc/aAbHP5sGxz/PBsc/AwfHPzcHxz9qB8c/ngfHP9IHxz8FCMc/OQjHP2wIxz+fCMc/0wjHPwYJ",
    "xz86Ccc/bQnHP6AJxz/TCcc/BgrHPzkKxz9tCsc/oArHP9MKxz8GC8c/OAvHP2sLxz+eC8c/0QvHPwQMxz82DMc/aQzHP5wMxz/O",
    "DMc/AQ3HPzMNxz9mDcc/mA3HP8sNxz/9Dcc/MA7HP2IOxz+UDsc/xg7HP/gOxz8rD8c/XQ/HP48Pxz/BD8c/8w/HPyUQxz9XEMc/",
    "iBDHP7oQxz/sEMc/HhHHP1ARxz+BEcc/sxHHP+QRxz8WEsc/SBLHP3kSxz+rEsc/3BLHPw0Txz8/E8c/cBPHP6ETxz/SE8c/BBTH",
    "PzUUxz9mFMc/lxTHP8gUxz/5FMc/KhXHP1sVxz+MFcc/vRXHP+0Vxz8eFsc/TxbHP4AWxz+wFsc/4RbHPxIXxz9CF8c/cxfHP6MX",
    "xz/UF8c/BBjHPzQYxz9lGMc/lRjHP8UYxz/2GMc/JhnHP1YZxz+GGcc/thnHP+YZxz8WGsc/RhrHP3Yaxz+mGsc/1hrHPwYbxz82",
    "G8c/ZRvHP5Ubxz/FG8c/9RvHPyQcxz9UHMc/gxzHP7Mcxz/iHMc/Eh3HP0Edxz9xHcc/oB3HP88dxz/+Hcc/Lh7HP10exz+MHsc/",
    "ux7HP+oexz8ZH8c/SB/HP3cfxz+mH8c/1R/HPwQgxz8zIMc/YiDHP5Egxz+/IMc/7iDHPx0hxz9LIcc/eiHHP6khxz/XIcc/BiLH",
    "PzQixz9jIsc/kSLHP78ixz/uIsc/HCPHP0ojxz95I8c/pyPHP9Ujxz8DJMc/MSTHP18kxz+NJMc/uyTHP+kkxz8XJcc/RSXHP3Ml",
    "xz+hJcc/zyXHP/wlxz8qJsc/WCbHP4Ymxz+zJsc/4SbHPw4nxz88J8c/aSfHP5cnxz/EJ8c/8ifHPx8oxz9MKMc/eijHP6coxz/U",
    "KMc/ASnHPy8pxz9cKcc/iSnHP7Ypxz/jKcc/ECrHPz0qxz9qKsc/lyrHP8Qqxz/xKsc/HSvHP0orxz93K8c/pCvHP9Arxz/9K8c/",
    "KizHP1Ysxz+DLMc/ryzHP9wsxz8ILcc/NS3HP2Etxz+NLcc/ui3HP+Ytxz8SLsc/Py7HP2suxz+XLsc/wy7HP+8uxz8bL8c/Ry/H",
    "P3Mvxz+fL8c/yy/HP/cvxz8jMMc/TzDHP3swxz+nMMc/0jDHP/4wxz8qMcc/VTHHP4Exxz+tMcc/2DHHPwQyxz8vMsc/WzLHP4Yy",
    "xz+yMsc/3TLHPwkzxz80M8c/XzPHP4ozxz+2M8c/4TPHPww0xz83NMc/YjTHP400xz+4NMc/4zTHPw41xz85Ncc/ZDXHP481xz+6",
    "Ncc/5TXHPxA2xz87Nsc/ZTbHP5A2xz+7Nsc/5TbHPxA3xz87N8c/ZTfHP5A3xz+6N8c/5TfHPw84xz86OMc/ZDjHP444xz+5OMc/",
    "4zjHPw05xz84Occ/YjnHP4w5xz+2Occ/4DnHPwo6xz80Osc/XjrHP4k6xz+yOsc/3DrHPwY7xz8wO8c/WjvHP4Q7xz+uO8c/2DvH",
    "PwE8xz8rPMc/VTzHP348xz+oPMc/0jzHP/s8xz8lPcc/Tj3HP3g9xz+hPcc/yz3HP/Q9xz8dPsc/Rz7HP3A+xz+ZPsc/wz7HP+w+",
    "xz8VP8c/Pj/HP2c/xz+QP8c/uT/HP+M/xz8MQMc/NUDHP15Axz+GQMc/r0DHP9hAxz8BQcc/KkHHP1NBxz98Qcc/pEHHP81Bxz/2",
    "Qcc/HkLHP0dCxz9wQsc/mELHP8FCxz/pQsc/EkPHPzpDxz9jQ8c/i0PHP7NDxz/cQ8c/BETHPyxExz9VRMc/fUTHP6VExz/NRMc/",
    "9kTHPx5Fxz9GRcc/bkXHP5ZFxz++Rcc/5kXHPw5Gxz82Rsc/XkbHP4ZGxz+uRsc/1UbHP/1Gxz8lR8c/TUfHP3RHxz+cR8c/xEfH",
    "P+tHxz8TSMc/O0jHP2JIxz+KSMc/sUjHP9lIxz8AScc/KEnHP09Jxz92Scc/nknHP8VJxz/sScc/FErHPztKxz9iSsc/iUrHP7FK",
    "xz/YSsc//0rHPyZLxz9NS8c/dEvHP5tLxz/CS8c/6UvHPxBMxz83TMc/XkzHP4VMxz+rTMc/0kzHP/lMxz8gTcc/Rk3HP21Nxz+U",
    "Tcc/uk3HP+FNxz8ITsc/Lk7HP1VOxz97Tsc/ok7HP8hOxz/vTsc/FU/HPztPxz9iT8c/iE/HP65Pxz/VT8c/+0/HPyFQxz9HUMc/",
    "blDHP5RQxz+6UMc/4FDHPwZRxz8sUcc/UlHHP3hRxz+eUcc/xFHHP+pRxz8QUsc/NlLHP1xSxz+BUsc/p1LHP81Sxz/zUsc/GVPH",
    "Pz5Txz9kU8c/ilPHP69Txz/VU8c/+lPHPyBUxz9FVMc/a1THP5BUxz+2VMc/21THPwFVxz8mVcc/S1XHP3FVxz+WVcc/u1XHP+FV",
    "xz8GVsc/K1bHP1BWxz91Vsc/m1bHP8BWxz/lVsc/ClfHPy9Xxz9UV8c/eVfHP55Xxz/DV8c/6FfHPw1Yxz8xWMc/VljHP3tYxz+g",
    "WMc/xVjHP+lYxz8OWcc/M1nHP1dZxz98Wcc/oVnHP8VZxz/qWcc/DlrHPzNaxz9YWsc/fFrHP6Baxz/FWsc/6VrHPw5bxz8yW8c/",
    "VlvHP3tbxz+fW8c/w1vHP+hbxz8MXMc/MFzHP1Rcxz94XMc/nFzHP8Fcxz/lXMc/CV3HPy1dxz9RXcc/dV3HP5ldxz+9Xcc/4V3H",
    "PwRexz8oXsc/TF7HP3Bexz+UXsc/uF7HP9texz//Xsc/I1/HP0Zfxz9qX8c/jl/HP7Ffxz/VX8c/+V/HPxxgxz9AYMc/Y2DHP4dg",
    "xz+qYMc/zmDHP/Fgxz8UYcc/OGHHP1thxz9+Ycc/omHHP8Vhxz/oYcc/C2LHPy9ixz9SYsc/dWLHP5hixz+7Ysc/3mLHPwFjxz8l",
    "Y8c/SGPHP2tjxz+OY8c/sWPHP9Njxz/2Y8c/GWTHPzxkxz9fZMc/gmTHP6Vkxz/HZMc/6mTHPw1lxz8wZcc/UmXHP3Vlxz+YZcc/",
    "umXHP91lxz8AZsc/ImbHP0Vmxz9nZsc/imbHP6xmxz/PZsc/8WbHPxNnxz82Z8c/WGfHP3tnxz+dZ8c/v2fHP+Fnxz8EaMc/JmjH",
    "P0hoxz9qaMc/jWjHP69oxz/RaMc/82jHPxVpxz83acc/WWnHP3tpxz+dacc/v2nHP+Fpxz8Dasc/JWrHP0dqxz9pasc/i2rHP6xq",
    "xz/Oasc/8GrHPxJrxz80a8c/VWvHP3drxz+Za8c/umvHP9xrxz/+a8c/H2zHP0Fsxz9ibMc/hGzHP6Vsxz/HbMc/6GzHPwptxz8r",
    "bcc/TW3HP25txz+Pbcc/sW3HP9Jtxz/zbcc/FW7HPzZuxz9Xbsc/eG7HP5puxz+7bsc/3G7HP/1uxz8eb8c/P2/HP2Bvxz+Cb8c/",
    "o2/HP8Rvxz/lb8c/BnDHPydwxz9HcMc/aHDHP4lwxz+qcMc/y3DHP+xwxz8Nccc/LXHHP05xxz9vccc/kHHHP7Bxxz/Rccc/8nHH",
    "PxJyxz8zcsc/VHLHP3Ryxz+Vcsc/tXLHP9Zyxz/2csc/F3PHPzdzxz9Yc8c/eHPHP5lzxz+5c8c/2nPHP/pzxz8adMc/O3THP1t0",
    "xz97dMc/m3THP7x0xz/cdMc//HTHPxx1xz88dcc/XHXHP311xz+ddcc/vXXHP911xz/9dcc/HXbHPz12xz9ddsc/fXbHP512xz+9",
    "dsc/3XbHP/x2xz8cd8c/PHfHP1x3xz98d8c/nHfHP7t3xz/bd8c/+3fHPxt4xz86eMc/WnjHP3p4xz+ZeMc/uXjHP9h4xz/4eMc/",
    "GHnHPzd5xz9Xecc/dnnHP5Z5xz+1ecc/1HnHP/R5xz8Tesc/M3rHP1J6xz9xesc/kXrHP7B6xz/Pesc/73rHPw57xz8te8c/THvH",
    "P2t7xz+Le8c/qnvHP8l7xz/oe8c/B3zHPyZ8xz9FfMc/ZHzHP4N8xz+ifMc/wXzHP+B8xz//fMc/Hn3HPz19xz9cfcc/e33HP5p9",
    "xz+5fcc/133HP/Z9xz8Vfsc/NH7HP1N+xz9xfsc/kH7HP69+xz/Nfsc/7H7HPwt/xz8pf8c/SH/HP2d/xz+Ff8c/pH/HP8J/xz/h",
    "f8c//3/HPx6Axz88gMc/W4DHP3mAxz+XgMc/toDHP9SAxz/ygMc/EYHHPy+Bxz9Ngcc/bIHHP4qBxz+ogcc/xoHHP+WBxz8Dgsc/",
    "IYLHPz+Cxz9dgsc/e4LHP5mCxz+4gsc/1oLHP/SCxz8Sg8c/MIPHP06Dxz9sg8c/ioPHP6iDxz/Fg8c/44PHPwGExz8fhMc/PYTH",
    "P1uExz95hMc/loTHP7SExz/ShMc/8ITHPw2Fxz8rhcc/SYXHP2aFxz+Ehcc/ooXHP7+Fxz/dhcc/+4XHPxiGxz82hsc/U4bHP3GG",
    "xz+Ohsc/rIbHP8mGxz/nhsc/BIfHPyKHxz8/h8c/XIfHP3qHxz+Xh8c/tIfHP9KHxz/vh8c/DIjHPymIxz9HiMc/ZIjHP4GIxz+e",
    "iMc/vIjHP9mIxz/2iMc/E4nHPzCJxz9Nicc/aonHP4eJxz+kicc/wYnHP96Jxz/7icc/GIrHPzWKxz9Sisc/b4rHP4yKxz+pisc/",
    "xorHP+OKxz//isc/HIvHPzmLxz9Wi8c/c4vHP4+Lxz+si8c/yYvHP+aLxz8CjMc/H4zHPzyMxz9YjMc/dYzHP5GMxz+ujMc/y4zH",
    "P+eMxz8Ejcc/II3HPz2Nxz9Zjcc/do3HP5KNxz+vjcc/y43HP+eNxz8Ejsc/II7HPz2Oxz9Zjsc/dY7HP5KOxz+ujsc/yo7HP+aO",
    "xz8Dj8c/H4/HPzuPxz9Xj8c/dI/HP5CPxz+sj8c/yI/HP+SPxz8AkMc/HJDHPziQxz9UkMc/cJDHP4yQxz+okMc/xJDHP+CQxz/8",
    "kMc/GJHHPzSRxz9Qkcc/bJHHP4iRxz+kkcc/wJHHP9uRxz/3kcc/E5LHPy+Sxz9Lksc/ZpLHP4KSxz+eksc/upLHP9WSxz/xksc/",
    "DZPHPyiTxz9Ek8c/X5PHP3uTxz+Xk8c/spPHP86Txz/pk8c/BZTHPyCUxz88lMc/V5THP3OUxz+OlMc/qpTHP8WUxz/glMc//JTH",
    "PxeVxz8ylcc/TpXHP2mVxz+Elcc/oJXHP7uVxz/Wlcc/8ZXHPw2Wxz8olsc/Q5bHP16Wxz95lsc/lJbHP7CWxz/Llsc/5pbHPwGX",
    "xz8cl8c/N5fHP1KXxz9tl8c/iJfHP6OXxz++l8c/2ZfHP/SXxz8PmMc/KpjHP0WYxz9gmMc/e5jHP5WYxz+wmMc/y5jHP+aYxz8B",
    "mcc/G5nHPzaZxz9Rmcc/bJnHP4aZxz+hmcc/vJnHP9eZxz/xmcc/DJrHPyaaxz9Bmsc/XJrHP3aaxz+Rmsc/q5rHP8aaxz/gmsc/",
    "+5rHPxabxz8wm8c/SpvHP2Wbxz9/m8c/mpvHP7Sbxz/Pm8c/6ZvHPwOcxz8enMc/OJzHP1Kcxz9tnMc/h5zHP6Gcxz+8nMc/1pzH",
    "P/Ccxz8Kncc/JJ3HPz+dxz9Zncc/c53HP42dxz+nncc/wZ3HP9ydxz/2ncc/EJ7HPyqexz9Ensc/Xp7HP3iexz+Snsc/rJ7HP8ae",
    "xz/gnsc/+p7HPxSfxz8un8c/SJ/HP2Gfxz97n8c/lZ/HP6+fxz/Jn8c/45/HP/2fxz8WoMc/MKDHP0qgxz9koMc/faDHP5egxz+x",
    "oMc/yqDHP+Sgxz/+oMc/F6HHPzGhxz9Locc/ZKHHP36hxz+Yocc/saHHP8uhxz/kocc//qHHPxeixz8xosc/SqLHP2Sixz99osc/",
    "l6LHP7Cixz/Josc/46LHP/yixz8Wo8c/L6PHP0ijxz9io8c/e6PHP5Sjxz+uo8c/x6PHP+Cjxz/5o8c/E6THPyykxz9FpMc/XqTH",
    "P3ekxz+RpMc/qqTHP8Okxz/cpMc/9aTHPw6lxz8npcc/QKXHP1qlxz9zpcc/jKXHP6Wlxz++pcc/16XHP/Clxz8Jpsc/IqbHPzqm",
    "xz9Tpsc/bKbHP4Wmxz+epsc/t6bHP9Cmxz/ppsc/AafHPxqnxz8zp8c/TKfHP2Wnxz99p8c/lqfHP6+nxz/Ip8c/4KfHP/mnxz8S",
    "qMc/KqjHP0Ooxz9cqMc/dKjHP42oxz+mqMc/vqjHP9eoxz/vqMc/CKnHPyCpxz85qcc/UqnHP2qpxz+Dqcc/m6nHP7Opxz/Mqcc/",
    "5KnHP/2pxz8Vqsc/LqrHP0aqxz9eqsc/d6rHP4+qxz+nqsc/wKrHP9iqxz/wqsc/CavHPyGrxz85q8c/UavHP2qrxz+Cq8c/mqvH",
    "P7Krxz/Kq8c/46vHP/urxz8TrMc/K6zHP0Osxz9brMc/c6zHP4usxz+jrMc/u6zHP9Ssxz/srMc/BK3HPxytxz80rcc/TK3HP2Ot",
    "xz97rcc/k63HP6utxz/Drcc/263HP/Otxz8Lrsc/I67HPzuuxz9Srsc/aq7HP4Kuxz+arsc/sq7HP8muxz/hrsc/+a7HPxGvxz8o",
    "r8c/QK/HP1ivxz9vr8c/h6/HP5+vxz+2r8c/zq/HP+avxz/9r8c/FbDHPy2wxz9EsMc/XLDHP3Owxz+LsMc/orDHP7qwxz/RsMc/",
    "6bDHPwCxxz8Yscc/L7HHP0exxz9escc/dbHHP42xxz+kscc/vLHHP9Oxxz/qscc/ArLHPxmyxz8wssc/SLLHP1+yxz92ssc/jbLH",
    "P6Wyxz+8ssc/07LHP+qyxz8Cs8c/GbPHPzCzxz9Hs8c/XrPHP3azxz+Ns8c/pLPHP7uzxz/Ss8c/6bPHPwC0xz8XtMc/LrTHP0W0",
    "xz9ctMc/c7THP4q0xz+htMc/uLTHP8+0xz/mtMc//bTHPxS1xz8rtcc/QrXHP1m1xz9wtcc/h7XHP561xz+0tcc/y7XHP+K1xz/5",
    "tcc/ELbHPya2xz89tsc/VLbHP2u2xz+Btsc/mLbHP6+2xz/Gtsc/3LbHP/O2xz8Kt8c/ILfHPze3xz9Ot8c/ZLfHP3u3xz+St8c/",
    "qLfHP7+3xz/Vt8c/7LfHPwK4xz8ZuMc/L7jHP0a4xz9cuMc/c7jHP4m4xz+guMc/trjHP824xz/juMc/+rjHPxC5xz8mucc/PbnH",
    "P1O5xz9qucc/gLnHP5a5xz+tucc/w7nHP9m5xz/wucc/BrrHPxy6xz8yusc/SbrHP1+6xz91usc/i7rHP6G6xz+4usc/zrrHP+S6",
    "xz/6usc/ELvHPya7xz89u8c/U7vHP2m7xz9/u8c/lbvHP6u7xz/Bu8c/17vHP+27xz8DvMc/GbzHPy+8xz9FvMc/W7zHP3G8xz+H",
    "vMc/nbzHP7O8xz/JvMc/37zHP/W8xz8Lvcc/Ib3HPza9xz9Mvcc/Yr3HP3i9xz+Ovcc/pL3HP7m9xz/Pvcc/5b3HP/u9xz8Rvsc/",
    "Jr7HPzy+xz9Svsc/Z77HP32+xz+Tvsc/qb7HP76+xz/Uvsc/6r7HP/++xz8Vv8c/Kr/HP0C/xz9Wv8c/a7/HP4G/xz+Wv8c/rL/H",
    "P8G/xz/Xv8c/7b/HPwLAxz8YwMc/LcDHP0PAxz9YwMc/bcDHP4PAxz+YwMc/rsDHP8PAxz/ZwMc/7sDHPwPBxz8Zwcc/LsHHP0PB",
    "xz9Zwcc/bsHHP4PBxz+Zwcc/rsHHP8PBxz/Zwcc/7sHHPwPCxz8Ywsc/LsLHP0PCxz9Ywsc/bcLHP4LCxz+Ywsc/rcLHP8LCxz/X",
    "wsc/7MLHPwHDxz8Ww8c/LMPHP0HDxz9Ww8c/a8PHP4DDxz+Vw8c/qsPHP7/Dxz/Uw8c/6cPHP/7Dxz8TxMc/KMTHPz3Exz9SxMc/",
    "Z8THP3zExz+RxMc/psTHP7vExz/QxMc/5MTHP/nExz8Oxcc/I8XHPzjFxz9Nxcc/YsXHP3bFxz+Lxcc/oMXHP7XFxz/Kxcc/3sXH",
    "P/PFxz8Ixsc/HcbHPzHGxz9Gxsc/W8bHP2/Gxz+Exsc/mcbHP63Gxz/Cxsc/18bHP+vGxz8Ax8c/FcfHPynHxz8+x8c/UsfHP2fH",
    "xz98x8c/kMfHP6XHxz+5x8c/zsfHP+LHxz/3x8c/C8jHPyDIxz8=",
].join("");

let table: Float32Array | undefined;

/** `flt_8610B4[0..4096]`, decoded on first use. */
export function retailAtanTable(): Float32Array {
    if (!table) {
        const bytes = atob(TABLE_BASE64);
        const view = new DataView(new ArrayBuffer(bytes.length));
        for (let i = 0; i < bytes.length; i++) {
            view.setUint8(i, bytes.charCodeAt(i));
        }
        table = new Float32Array(TABLE_SIZE);
        for (let i = 0; i < TABLE_SIZE; i++) {
            table[i] = view.getFloat32(i * 4, true);
        }
    }
    return table;
}

/** `Math::CalcAngle(y, x)` in radians, -pi..pi. Both arguments are stored to a float32 first. */
export function retailAtan2(y: number, x: number): number {
    const xf = X87Chop.toFloat32(x);
    const yf = X87Chop.toFloat32(y);
    if (xf === 0) {
        return yf === 0 ? 0 : yf > 0 ? HALF_PI_FLOAT : -HALF_PI_FLOAT;
    }
    const index = Math.abs(Math.trunc(X87Chop.div(X87Chop.div(yf, xf), RATIO_STEP)));
    let angle = index < TABLE_SIZE ? retailAtanTable()[index] : HALF_PI_FLOAT;
    if (xf < 0) {
        angle = X87Chop.sub(PI, angle);
    }
    return yf < 0 ? -angle : angle;
}
