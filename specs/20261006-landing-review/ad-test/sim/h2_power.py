# H2 power simulation for the poc1 ad test (../preregistration.md).
# Three angles at $378 each ($18/day x 21 days), CPM $3 to $12, design effect 1 to 3,
# 2,000 runs per cell. Winner: significantly above both others (|z| > 2.394, alpha 0.05/3)
# and at least 1.25x their CTR. Needs Python 3.12+ (random.binomialvariate).
# Run: python3 h2_power.py > h2_power.out  (seeded, so the output reproduces exactly)
import math, random
random.seed(7)
Z=2.394  # two-sided alpha 0.05/3
def ztest(c1,n1,c2,n2):
    p=(c1+c2)/(n1+n2)
    se=math.sqrt(p*(1-p)*(1/n1+1/n2))
    return 0 if se==0 else (c1/n1-c2/n2)/se
def classify(c,n):
    k=len(c); rates=[c[i]/n for i in range(k)]
    sig=[[ztest(c[i],n,c[j],n) for j in range(k)] for i in range(k)]
    for i in range(k):
        if all(sig[i][j]>Z and rates[j]>0 and rates[i]/rates[j]>=1.25 or (j==i) or (rates[j]==0 and sig[i][j]>Z) for j in range(k)):
            return ('winner',i)
    for i in range(k):
        if all(sig[j][i]>Z for j in range(k) if j!=i):
            return ('loser',i)
    return ('none',None)
def run(ps,n,reps=2000,best=None):
    out={'win_right':0,'win_wrong':0,'loser':0,'none':0}
    for _ in range(reps):
        c=[random.binomialvariate(int(n),p) for p in ps]
        r,i=classify(c,int(n))
        if r=='winner':
            out['win_right' if i==best else 'win_wrong']+=1
        else: out[r]+=1
    return {k:round(v/reps,3) for k,v in out.items()}
spend=378
scen={'null .30/.30/.30':([.003,.003,.003],None),'2x .25/.25/.50':([.0025,.0025,.005],2),
      'graded .25/.375/.50':([.0025,.00375,.005],2),'1.5x .30/.30/.45':([.003,.003,.0045],2),
      'low 2x .10/.10/.20':([.001,.001,.002],2),'3x .20/.20/.60':([.002,.002,.006],2)}
for cpm in [3,6,9,12]:
    imps=spend/cpm*1000
    for deff in [1,2,3]:
        n=imps/deff
        for name,(ps,b) in scen.items():
            print(f"CPM{cpm} imps{int(imps)} deff{deff} n_eff{int(n)} {name}: {run(ps,n,best=b)}")
